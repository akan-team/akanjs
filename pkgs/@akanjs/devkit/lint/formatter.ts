import { existsSync } from "node:fs";
import path from "node:path";
import { CliError } from "../util/cliError";
import { CommandLine } from "./commandLine";
import { FmtConfig } from "./fmtConfig";
import type { LintDiagnostic } from "./linter";
import { WithheldEnvFile } from "./withheldEnvFile";

export interface FormatOutcome {
  //? Written when the run writes, in need of formatting when it only checks; relative to the root.
  files: string[];
  diagnostics: LintDiagnostic[];
}

//* `bun fmt` lays the code out, orders imports and sorts classes; `Linter` reports what `bun lint` finds.
export class Formatter {
  static readonly #located = /^\s+at (.+):(\d+):(\d+)$/;
  static readonly #unsorted = ": sortTailwindcss could not find the order of some classes.";

  static async run({
    root,
    targets,
    write,
  }: {
    root: string;
    targets: string[];
    write: boolean;
  }): Promise<FormatOutcome> {
    FmtConfig.assertConfigured(root);
    const outcome: FormatOutcome = { files: [], diagnostics: [] };
    for (const batch of CommandLine.batchArgs(targets.map((target) => Formatter.#relative(root, target)))) {
      const { stdout, diagnostics } = await Formatter.#spawn(root, ["--list-different", ...batch]);
      outcome.diagnostics.push(...diagnostics);
      outcome.files.push(
        ...stdout
          .split("\n")
          .map((line) => line.trim().replaceAll("\\", "/"))
          .filter(Boolean),
      );
    }
    //? Under the oxfmt flavor a writing run prints a count and no file name, so the list comes from a checking run.
    if (write) for (const batch of CommandLine.batchArgs(outcome.files)) await Formatter.#spawn(root, batch);
    return outcome;
  }

  static async #spawn(root: string, args: string[]) {
    const proc = Bun.spawn(
      [
        process.execPath,
        "fmt",
        //? A `fmt` script in package.json would run in place of the formatter.
        "--no-script",
        "--no-error-on-unmatched-pattern",
        //? Named, .gitignore also covers a file passed by path; left to its default it covers only a folder's walk.
        ...(existsSync(path.join(root, ".gitignore")) ? ["--ignore-path=.gitignore"] : []),
        ...args,
      ],
      { cwd: root, stdout: "pipe", stderr: "pipe" },
    );
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    const diagnostics = Formatter.parseErrors(stderr, Formatter.#missingStylesheet(root));
    //? 1 says only that a checked file needs formatting; anything above it is a failure stderr explains.
    if (exitCode > 1 && diagnostics.length === 0)
      throw new CliError(
        "failed",
        stderr.trim() && !WithheldEnvFile.namesEnvFile(stderr)
          ? stderr.trim()
          : `bun fmt exited with ${exitCode} and named no file.`,
      );
    return { stdout, diagnostics };
  }

  //? stderr quotes the source line above each error; only the message and the position under it are read.
  static parseErrors(stderr: string, missingStylesheet: string | null = null): LintDiagnostic[] {
    const lines = stderr.split("\n");
    return lines.flatMap((line, index): LintDiagnostic[] => {
      if (!line.startsWith("error: ")) return [];
      const message = line.slice("error: ".length);
      const [, file, lineNo, column] = lines[index + 1]?.match(Formatter.#located) ?? [];
      if (file)
        return [Formatter.#error(message, { path: file, start: { line: Number(lineNo), column: Number(column) } })];
      const colon = message.indexOf(Formatter.#unsorted);
      if (colon <= 0) return [];
      const unsortedFile = message.slice(0, colon);
      const unsorted = message.slice(colon + 2);
      return [
        Formatter.#error(
          missingStylesheet
            ? `${unsorted} The class order stylesheet ${missingStylesheet} is missing: run \`bun install\`.`
            : unsorted,
          { path: unsortedFile },
        ),
      ];
    });
  }

  static #error(message: string, location: { path: string; start?: { line: number; column: number } }) {
    return {
      severity: "error" as const,
      category: "format",
      message,
      location: { ...location, path: location.path.replaceAll("\\", "/") },
    };
  }

  static #missingStylesheet(root: string) {
    const sort = FmtConfig.read(root)?.sortTailwindcss;
    const stylesheet = sort && typeof sort === "object" && "stylesheet" in sort ? sort.stylesheet : null;
    return typeof stylesheet === "string" && !existsSync(path.resolve(root, stylesheet)) ? stylesheet : null;
  }

  static #relative(root: string, target: string) {
    const relative = path.relative(root, path.resolve(root, target));
    return relative === "" ? "." : relative.startsWith("..") || path.isAbsolute(relative) ? target : relative;
  }

  readonly formatRoot: string;

  constructor(cwdPath: string) {
    this.formatRoot = FmtConfig.rootOf(cwdPath);
  }

  //? Missing paths are dropped: a template may decline a file.
  async fixFiles(filePaths: string[]): Promise<{ fixed: string[] }> {
    const targets = filePaths
      .map((filePath) => (path.isAbsolute(filePath) ? filePath : path.join(this.formatRoot, filePath)))
      .filter(existsSync);
    if (targets.length === 0) return { fixed: [] };
    const { files } = await Formatter.run({ root: this.formatRoot, targets, write: true });
    return { fixed: files.map((file) => path.join(this.formatRoot, file)) };
  }
}
