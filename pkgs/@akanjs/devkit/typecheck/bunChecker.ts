import { realpath } from "node:fs/promises";
import { WithheldEnvFile } from "../lint/withheldEnvFile";
import { CliError } from "../util/cliError";
import { BunCheckOutput } from "./bunCheckOutput";
import type { TypecheckRecord } from "./typeChecker";

export interface BunRuntime {
  path: string;
  version: string;
}

//? The checker's own text never reaches a log: a TypeScript message quotes the literal of the env file it is about.
export class BunChecker {
  static readonly bunRange = ">=1.5.0";
  static readonly #typeErrorExitCode = 1;

  constructor(
    readonly root: string,
    readonly env: Record<string, string | undefined>,
    readonly bun: BunRuntime = { path: process.execPath, version: Bun.version },
  ) {}

  //? `bun check` writes its state under the name it is given with `.bun-check` put before `.tsbuildinfo`.
  static buildInfoOf(tsBuildInfoFile: string) {
    return tsBuildInfoFile.replace(/(\.tsbuildinfo)?$/, ".bun-check.tsbuildinfo");
  }

  async check(tsconfigPath: string, tsBuildInfoFile?: string): Promise<TypecheckRecord[]> {
    if (!Bun.semver.satisfies(this.bun.version.replace(/-.*$/, ""), BunChecker.bunRange))
      throw new CliError(
        "failed",
        `This workspace typechecks with \`bun check\`, which needs Bun ${BunChecker.bunRange}, but this is Bun ${this.bun.version}. Run \`bun upgrade\`, or set AKAN_TYPECHECKER=tsc.`,
      );
    const { exitCode, signalCode, stdout, stderr } = await this.#run([
      "check",
      "--no-script",
      "--no-pretty",
      "--all",
      "-p",
      tsconfigPath,
      ...(tsBuildInfoFile ? ["--incremental", "--tsBuildInfoFile", tsBuildInfoFile] : []),
    ]);
    const cwd = await realpath(this.root).catch(() => this.root);
    const printed = BunCheckOutput.read(stdout, this.root, cwd);
    const logged = BunCheckOutput.read(stderr, this.root, cwd);
    const records = [...printed.records, ...logged.records];
    const summary = [...printed.summary, ...logged.summary];
    if (exitCode === 0 && summary.length > 0) return records;
    if (exitCode === BunChecker.#typeErrorExitCode && records.some(({ severity }) => severity === "error"))
      return records;
    throw new CliError("failed", BunChecker.#failure(exitCode, signalCode, records, summary));
  }

  async #run(args: string[]) {
    try {
      const proc = Bun.spawn([this.bun.path, ...args], {
        cwd: this.root,
        env: { ...this.env, NO_COLOR: "1" },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return { exitCode, signalCode: proc.signalCode, stdout, stderr };
    } catch (error) {
      throw new CliError("failed", `bun check did not start: ${CliError.messageOf(error)}`, { cause: error });
    }
  }

  static #failure(exitCode: number, signalCode: string | number | null, records: TypecheckRecord[], summary: string[]) {
    const how =
      exitCode === 0
        ? "bun check exited 0 without the summary of a finished check, so nothing says the project was checked"
        : `bun check did not finish a check (${signalCode ? `signal ${signalCode}` : `exit code ${exitCode}`}) and reported no type error`;
    const namesEnvFile =
      records.some(({ file }) => WithheldEnvFile.isEnvFile(file ?? undefined)) ||
      summary.some((line) => WithheldEnvFile.namesEnvFile(line));
    const said = namesEnvFile ? ["What it printed is withheld because it names an env file."] : summary.slice(-20);
    return [`${how}. Set AKAN_TYPECHECKER=tsc to check with TypeScript's own compiler.`, ...said].join("\n");
  }
}
