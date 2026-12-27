import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { BoundedChild } from "../util/boundedChild";
import { CliError } from "../util/cliError";
import { BunChecker } from "./bunChecker";
import { BunCheckOutput } from "./bunCheckOutput";
import { BunOnlyErrors } from "./bunOnlyErrors";
import type { TypecheckRecord } from "./typeChecker";
import { TypecheckFailure } from "./typecheckFailure";

export interface ProjectTypecheckOptions {
  clean?: boolean;
  incremental?: boolean;
  /** The project's own `*.test.ts` / `*.spec.ts`, `script/` and `akan.config.ts` as well. */
  tests?: boolean;
  /** `records` fails with a `TypecheckFailure` carrying one record per diagnostic instead of the printed report. */
  report?: "pretty" | "records";
}

//* tsc checks what the entries import, and nothing imports a test, a `script/` file or `akan.config.ts`, so each is
//* checked only when it is included by name. Each mode keeps a tsconfig and an incremental cache of its own, so one never invalidates the other.
export class ProjectTypecheck {
  static readonly #testIncludes = [
    "**/*.test.ts",
    "**/*.test.tsx",
    "**/*.spec.ts",
    "**/*.spec.tsx",
    "script/**/*.ts",
    "akan.config.ts",
  ];
  static readonly #excludes = [".akan/**", "node_modules/**", "local/**"];

  constructor(
    readonly projectDir: string,
    readonly workspaceRoot: string,
    readonly env: Record<string, string | undefined>,
  ) {}

  get typecheckDir() {
    return path.join(this.projectDir, ".akan", "typecheck");
  }

  /** `entries`: relative to the typecheck folder (`../../server.ts`). */
  async run(
    entries: string[],
    { clean = false, incremental = true, tests = false, report = "pretty" }: ProjectTypecheckOptions = {},
  ) {
    const name = tests ? "tsconfig.tests" : "tsconfig";
    await mkdir(this.typecheckDir, { recursive: true });
    const tsconfig = {
      extends: "../../tsconfig.json",
      compilerOptions: { noEmit: true, incremental, tsBuildInfoFile: `./${name}.tsbuildinfo` },
      include: [...entries, ...(tests ? ProjectTypecheck.#testIncludes.map((glob) => `../../${glob}`) : [])],
      ...(tests ? { exclude: ProjectTypecheck.#excludes.map((glob) => `../../${glob}`) } : {}),
      references: [],
    };
    const tsconfigPath = path.join(this.typecheckDir, `${name}.json`);
    await Bun.write(tsconfigPath, `${JSON.stringify(tsconfig, null, 2)}\n`);
    const buildInfo = path.join(this.typecheckDir, `${name}.tsbuildinfo`);
    if (clean) for (const file of [buildInfo, BunChecker.buildInfoOf(buildInfo)]) await rm(file, { force: true });
    //? Bun 1.5.1 keeps what `bun check` found only where its flag asks for it, whatever `incremental` in the tsconfig says.
    return await this.check(tsconfigPath, report, incremental ? buildInfo : undefined);
  }

  //? The project's own tsconfig, not one extending it from the cache folder: there the default `include` would
  //? resolve from that folder, which holds no source.
  async checkIncremental(tsconfigPath: string, cacheDir: string, report: "pretty" | "records" = "pretty") {
    await mkdir(cacheDir, { recursive: true });
    return await this.check(tsconfigPath, report, path.join(cacheDir, "tsconfig.tsbuildinfo"));
  }

  //? `bun` is `bun check`, which follows TypeScript 7 whatever `typescript` the workspace installs.
  async #checker(): Promise<"tsc" | "bun" | null> {
    const { AKAN_TYPECHECKER: named } = this.env;
    const checker = named || (await this.#workspaceChecker());
    if (!checker) return null;
    if (checker === "bun" || checker === "tsc") return checker;
    const where = named ? "AKAN_TYPECHECKER" : "`akan.typechecker` of the workspace's package.json";
    throw new CliError(
      "usage",
      `${where} is ${JSON.stringify(checker)}; it takes "bun" or "tsc". With neither set, \`bun check\` runs first and tsc decides where it fails.`,
    );
  }

  async #workspaceChecker() {
    const manifest = Bun.file(path.join(this.workspaceRoot, "package.json"));
    if (!(await manifest.exists())) return undefined;
    return ((await manifest.json()) as { akan?: { typechecker?: unknown } }).akan?.typechecker;
  }

  async check(
    tsconfigPath: string,
    report: "pretty" | "records" = "pretty",
    tsBuildInfoFile?: string,
  ): Promise<TypecheckRecord[]> {
    const checker = await this.#checker();
    if (!checker) return await this.#checkWithEither(tsconfigPath, report, tsBuildInfoFile);
    if (checker === "bun") await this.#checkWithBun(tsconfigPath, report, tsBuildInfoFile);
    else await this.#checkWithTsc(tsconfigPath, report, tsBuildInfoFile);
    return [];
  }

  //? A workspace that chose no checker passed under tsc before, so what TypeScript 7 alone refuses stops no build of it.
  async #checkWithEither(tsconfigPath: string, report: "pretty" | "records", tsBuildInfoFile?: string) {
    const found = await new BunChecker(this.workspaceRoot, this.env)
      .check(tsconfigPath, tsBuildInfoFile)
      .catch((error: unknown) => [BunOnlyErrors.unfinished(error)]);
    const bunOnly = BunOnlyErrors.of(found);
    if (bunOnly.length) await this.#checkWithTsc(tsconfigPath, report, tsBuildInfoFile);
    return bunOnly;
  }

  async #checkWithTsc(tsconfigPath: string, report: "pretty" | "records", tsBuildInfoFile?: string) {
    const command = [process.execPath, await ProjectTypecheck.workerEntry(this.workspaceRoot)];
    const { stdout, stderr, exitCode, signalCode } = await BoundedChild.run(command, {
      name: "The type check",
      cwd: this.workspaceRoot,
      env: {
        ...this.env,
        AKAN_COMMAND_TYPE: "typecheck",
        AKAN_TYPECHECK_TSCONFIG: tsconfigPath,
        ...(tsBuildInfoFile ? { AKAN_TYPECHECK_BUILDINFO: tsBuildInfoFile } : {}),
        ...(report === "records" ? { AKAN_TYPECHECK_FORMAT: "json", AKAN_TYPECHECK_ROOT: this.workspaceRoot } : {}),
      },
    });
    if (exitCode === 0) return;
    const records = report === "records" ? ProjectTypecheck.#parseRecords(stdout) : null;
    if (records?.length) throw new TypecheckFailure(records);
    const output = (stderr || stdout).trim();
    if (exitCode === TypecheckFailure.workerExitCode && report === "pretty")
      throw new CliError("checkFailed", output || "Typecheck failed");
    throw new Error(
      output ||
        `Typecheck failed: its worker ${signalCode ? `was killed by ${signalCode}` : `exited with ${exitCode}`}`,
    );
  }

  async #checkWithBun(tsconfigPath: string, report: "pretty" | "records", tsBuildInfoFile?: string) {
    const records = await new BunChecker(this.workspaceRoot, this.env).check(tsconfigPath, tsBuildInfoFile);
    if (!records.some(({ severity }) => severity === "error")) return;
    if (report === "records") throw new TypecheckFailure(records);
    throw new CliError("checkFailed", BunCheckOutput.print(records));
  }

  static #parseRecords(stdout: string): TypecheckRecord[] | null {
    try {
      const parsed: unknown = JSON.parse(stdout);
      return Array.isArray(parsed) ? (parsed as TypecheckRecord[]) : null;
    } catch {
      return null;
    }
  }

  //? The workspace's own devkit first, then an installed one, then the entry a bundle puts beside its chunks.
  static async workerEntry(workspaceRoot: string) {
    const candidates = [
      path.join(workspaceRoot, "pkgs/@akanjs/devkit/typecheck/typecheck.proc.ts"),
      path.join(workspaceRoot, "node_modules/@akanjs/devkit/typecheck/typecheck.proc.ts"),
      path.join(import.meta.dir, "typecheck.proc.js"),
      path.join(import.meta.dir, "typecheck.proc.ts"),
      path.join(import.meta.dir, "..", "typecheck.proc.js"),
    ];
    for (const candidate of candidates) if (await Bun.file(candidate).exists()) return candidate;
    throw new Error(`[devkit] typecheck worker entry not found; looked in: ${candidates.join(", ")}`);
  }
}
