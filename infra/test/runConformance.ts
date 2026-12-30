import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TestTempDir } from "@akanjs/cli/application/testTempDir";
import { SuiteFiles } from "./conformance/SuiteFiles";

interface SuiteResult {
  name: string;
  exitCode: number;
  gating: boolean;
  failures?: string[];
}

/**
 * Runs the database-mode conformance suites against the backends in `compose.yaml`.
 *
 *   bun run testConformance                   framework suites, oldest and newest backend versions at once
 *   bun run testConformance --libs            also the lib signal suites in multiple and cluster mode (newest only)
 *   bun run testConformance --row=latest      one version row only (`min` or `latest`)
 *   bun run testConformance --keep            leave the backends up and print the variables that reach them
 *   bun run testConformance --given           framework suites on the backends AKAN_TEST_* already names, as CI does
 *   bun run testConformance --coverage        also write what each file's process ran under local/coverage
 *
 * `drawnDatabase.conformance.test.ts` compares the database layer with a model of it on random input, a fixed part here;
 * `severalWriters.conformance.test.ts` lets random writers meet on two servers, and `livePlans.conformance.test.ts` pages
 * with live lists. `AKAN_TEST_SEEDS=1-5000` in front of a `bun test` of one of them runs more of it, and
 * `AKAN_TEST_SEEDS=17` one case.
 *
 * Exits non-zero when a framework suite fails, or when a lib suite fails a test in multiple or cluster mode that it
 * passes in single mode — the lib suites run in single mode first as the baseline, so a failure the checkout has in
 * every mode (a missing credential, an uninstalled package) does not count against a mode. A known defect is a passing
 * `test.failing`, so a red run is a regression or a fixed defect whose marker was not removed.
 */
class ConformanceRun {
  static readonly #root = path.resolve(import.meta.dir, "../..");
  static readonly #composeFile = path.join(import.meta.dir, "compose.yaml");
  static readonly rows = {
    min: { redis: "redis-min", postgres: "postgres-min", pooler: "pooler-min" },
    latest: { redis: "redis", postgres: "postgres", pooler: "pooler" },
  } as const;
  static readonly #libs = (process.env.TEST_LIBS ?? "util,shared").split(",").filter(Boolean);

  readonly #isGiven: boolean;
  readonly #keep: boolean;
  readonly #withLibs: boolean;
  readonly #withCoverage: boolean;
  readonly #rowNames: (keyof typeof ConformanceRun.rows)[];
  readonly #project: string;

  constructor(args: string[]) {
    this.#isGiven = args.includes("--given");
    this.#keep = args.includes("--keep");
    this.#withLibs = args.includes("--libs");
    this.#withCoverage = args.includes("--coverage");
    const row = args.find((arg) => arg.startsWith("--row="))?.slice("--row=".length);
    if (row && !(row in ConformanceRun.rows)) throw new Error(`--row must be min or latest, not "${row}"`);
    this.#rowNames = row ? [row as keyof typeof ConformanceRun.rows] : ["min", "latest"];
    const owner = (process.env.BRANCH ?? "local").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    this.#project = this.#keep ? `akan-conformance-${owner}` : `akan-conformance-${owner}-${process.pid}`;
  }

  async run() {
    if (this.#isGiven) return ConformanceRun.#report([await this.#frameworkSuite("given", ConformanceRun.#givenEnv())]);
    const results: SuiteResult[] = [];
    await this.#compose(["up", "-d", "--wait"]);
    try {
      const rows = this.#rowNames.map(async (row) => await this.#frameworkSuite(row, await this.#envFor(row)));
      results.push(...(await Promise.all(rows)));
      if (this.#withLibs && this.#rowNames.includes("latest")) {
        const env = await this.#envFor("latest");
        await this.#ensureCli();
        for (const lib of ConformanceRun.#libs) {
          const single = await this.#libSuite(lib, "single", env);
          results.push({ name: `${lib} signal suite (single)`, exitCode: single.exitCode, gating: false });
          for (const mode of ["multiple", "cluster"] as const) {
            const run = await this.#libSuite(lib, mode, env);
            const beyondSingle = [...run.failures].filter((name) => !single.failures.has(name));
            // A run that failed without naming a test (a crash, a suite that never loaded) cannot be compared.
            const unexplained = run.exitCode !== 0 && run.failures.size === 0;
            results.push({
              name: `${lib} signal suite (${mode})`,
              exitCode: beyondSingle.length || unexplained ? 1 : 0,
              gating: true,
              failures: beyondSingle,
            });
          }
        }
      }
      if (this.#keep) this.#printEnv(await this.#envFor("latest"));
    } finally {
      if (!this.#keep) await this.#compose(["down", "-v"]);
    }
    return ConformanceRun.#report(results);
  }

  static #report(results: SuiteResult[]) {
    for (const { name, exitCode, gating, failures = [] } of results) {
      console.info(`${exitCode === 0 ? "pass" : gating ? "FAIL" : "fail (reported)"}  ${name}`);
      for (const failure of failures) console.info(`      fails here: ${failure}`);
    }
    return results.some(({ exitCode, gating }) => gating && exitCode !== 0) ? 1 : 0;
  }

  static #givenEnv() {
    const names = ["AKAN_TEST_REDIS_URL", "AKAN_TEST_POSTGRES_URL", "AKAN_TEST_POOLER_URL"];
    return Object.fromEntries(
      names.map((name) => {
        const url = process.env[name];
        if (!url) throw new Error(`--given needs ${name}`);
        return [name, url];
      }),
    );
  }

  /** Runs each file in a process of its own, a few beside each other, and prints what it wrote once it is done. */
  async #frameworkSuite(name: string, env: Record<string, string>): Promise<SuiteResult> {
    const cwd = path.join(ConformanceRun.#root, "pkgs/akanjs");
    const files = SuiteFiles.in(cwd);
    const cores = os.availableParallelism() / (this.#isGiven ? 1 : this.#rowNames.length);
    const databases = await ConformanceRun.#databasesOf(env.AKAN_TEST_POSTGRES_URL, Math.min(4, Math.ceil(cores)));
    console.info(`Running ${files.length} files of framework suites (${name}), ${databases.length} at once`);
    const waiting = files.values();
    const failed: string[] = [];
    await TestTempDir.use(async (temp) => {
      const runs = databases.map(async (database) => {
        const onDatabase = ConformanceRun.#onDatabase(env, database);
        for (const file of waiting) {
          const coverage = this.#withCoverage ? ConformanceRun.#coverageFlagsOf(name, file) : [];
          const proc = Bun.spawn(["bun", "test", "--isolate", "--timeout", "20000", ...coverage, `./${file}`], {
            cwd,
            env: { ...process.env, ...env, ...onDatabase, ...temp },
            stdout: "pipe",
            stderr: "pipe",
          });
          const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
          if ((await proc.exited) !== 0) failed.push(file);
          await Bun.write(Bun.stdout, `\n== ${name}: ${out}${err}\n`);
        }
      });
      await Promise.all(runs);
    });
    return { name: `framework suites (${name})`, exitCode: failed.length ? 1 : 0, gating: true, failures: failed };
  }

  static #coverageFlagsOf(row: string, file: string) {
    const dir = path.join(ConformanceRun.#root, "local/coverage/pkgs/akanjs", row, file.replaceAll(/[\\/]/g, "-"));
    return ["--coverage", "--coverage-reporter=lcov", `--coverage-dir=${dir}`];
  }

  //? One database each and not only a schema: CREATE INDEX CONCURRENTLY waits for every transaction open in its
  //? database, so a suite that builds one timed out on what another held open.
  static async #databasesOf(postgresUrl: string, parts: number) {
    const own = new URL(postgresUrl).pathname.slice(1);
    const admin = new Bun.SQL(ConformanceRun.#urlOf(postgresUrl, "postgres"), { max: 1 });
    const databases = Array.from({ length: parts }, (_, index) => (index ? `${own}_part${index + 1}` : own));
    try {
      for (const database of databases.slice(1)) {
        await admin.unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
        await admin.unsafe(`CREATE DATABASE "${database}" TEMPLATE "${own}"`);
      }
    } finally {
      await admin.close();
    }
    return databases;
  }

  static #onDatabase({ AKAN_TEST_POSTGRES_URL, AKAN_TEST_POOLER_URL }: Record<string, string>, database: string) {
    return {
      AKAN_TEST_POSTGRES_URL: ConformanceRun.#urlOf(AKAN_TEST_POSTGRES_URL, database),
      AKAN_TEST_POOLER_URL: ConformanceRun.#urlOf(AKAN_TEST_POOLER_URL, database),
    };
  }

  static #urlOf(base: string, database: string) {
    const url = new URL(base);
    url.pathname = `/${database}`;
    return url.toString();
  }

  async #libSuite(lib: string, mode: "single" | "multiple" | "cluster", env: Record<string, string>) {
    const proc = Bun.spawn(["bun", "dist/pkgs/@akanjs/cli/index.js", "test", lib, "--timeout", "20000"], {
      cwd: ConformanceRun.#root,
      env: { ...process.env, ...env, AKAN_TEST_DATABASE_MODE: mode },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err] = await Promise.all([
      ConformanceRun.#tee(proc.stdout, process.stdout),
      ConformanceRun.#tee(proc.stderr, process.stderr),
    ]);
    const exitCode = await proc.exited;
    await rm(path.join(ConformanceRun.#root, "libs", lib, "local"), { recursive: true, force: true });
    const text = Bun.stripANSI(`${out}\n${err}`);
    const failures = new Set([...text.matchAll(/^\(fail\) (.+?) \[[^\]]+\]$/gm)].map((match) => match[1] as string));
    return { exitCode, failures };
  }

  static async #tee(stream: ReadableStream<Uint8Array>, sink: NodeJS.WriteStream) {
    const decoder = new TextDecoder();
    let text = "";
    for await (const chunk of stream) {
      sink.write(chunk);
      text += decoder.decode(chunk, { stream: true });
    }
    return text;
  }

  async #envFor(rowName: keyof typeof ConformanceRun.rows) {
    const row = ConformanceRun.rows[rowName];
    return {
      AKAN_TEST_REDIS_URL: `redis://localhost:${await this.#port(row.redis, 6379)}`,
      AKAN_TEST_POSTGRES_URL: `postgres://akan:akan@localhost:${await this.#port(row.postgres, 5432)}/akan`,
      AKAN_TEST_POOLER_URL: `postgres://akan:akan@localhost:${await this.#port(row.pooler, 5432)}/akan`,
    };
  }

  async #port(service: string, containerPort: number) {
    const proc = Bun.spawn(
      [
        "docker",
        "compose",
        "-p",
        this.#project,
        "-f",
        ConformanceRun.#composeFile,
        "port",
        service,
        String(containerPort),
      ],
      { stdout: "pipe", stderr: "inherit" },
    );
    const output = (await new Response(proc.stdout).text()).trim();
    if ((await proc.exited) !== 0 || !output) throw new Error(`no published port for ${service}:${containerPort}`);
    return output.slice(output.lastIndexOf(":") + 1);
  }

  async #compose(args: string[]) {
    const exitCode = await this.#spawn(
      ["docker", "compose", "-p", this.#project, "-f", ConformanceRun.#composeFile, ...args],
      {},
    );
    if (exitCode !== 0) throw new Error(`docker compose ${args.join(" ")} exited with ${exitCode}`);
  }

  async #ensureCli() {
    if (existsSync(path.join(ConformanceRun.#root, "dist/pkgs/@akanjs/cli/index.js"))) return;
    if ((await this.#spawn(["bun", "run", "buildAkan"], {})) !== 0) throw new Error("bun run buildAkan failed");
  }

  async #spawn(command: string[], env: Record<string, string>) {
    const proc = Bun.spawn(command, {
      cwd: ConformanceRun.#root,
      env: { ...process.env, ...env },
      stdout: "inherit",
      stderr: "inherit",
    });
    return await proc.exited;
  }

  #printEnv(env: Record<string, string>) {
    console.info("\nBackends left running. To run a suite against them:");
    for (const [key, value] of Object.entries(env)) console.info(`  export ${key}=${value}`);
    console.info(`Stop them with: docker compose -p ${this.#project} -f infra/test/compose.yaml down -v\n`);
  }
}

process.exit(await new ConformanceRun(process.argv.slice(2)).run());
