import { appendFile } from "node:fs/promises";
import path from "node:path";
import { ChangedLines } from "./coverage/ChangedLines";
import { CoverageFloor, type TouchedFile } from "./coverage/CoverageFloor";
import { CoverageReport } from "./coverage/CoverageReport";
import { CoverageSummary, type FileCount } from "./coverage/CoverageSummary";

/**
 * Every coverage report of a run as one table, in the job summary of GitHub Actions or on the terminal.
 *
 *   bun infra/test/runCoverage.ts                   the reports `akan test --coverage` left in local/coverage
 *   bun infra/test/runCoverage.ts --reports=<dir>   those below another folder
 *   bun infra/test/runCoverage.ts --base=<ref>      also exit 1 when a file that gains 20 lines of code or more since
 *                                                   <ref> has tests run less than half of them; a moved line is not new
 */
class CoverageRun {
  static readonly #root = path.resolve(import.meta.dir, "../..");

  async run(args: string[]) {
    const valueOf = (name: string) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
    const reportsDir = path.resolve(valueOf("reports") ?? path.join(CoverageRun.#root, "local/coverage"));
    const base = valueOf("base");
    const report = await CoverageReport.read(CoverageRun.#root, reportsDir);
    if (report.isEmpty)
      throw new Error(`No coverage report is below ${reportsDir}. Write one with akan test --coverage.`);
    const touched = base ? await CoverageRun.#touchedSince(base, report) : null;
    const summary = CoverageSummary.markdown(await CoverageRun.#countsIn(report), touched);
    console.info(summary);
    const summaryPath = process.env.GITHUB_STEP_SUMMARY;
    if (summaryPath) await appendFile(summaryPath, summary);
    const under = touched?.filter(({ isUnder }) => isUnder) ?? [];
    for (const file of under) CoverageRun.#printUnder(file);
    return under.length ? 1 : 0;
  }

  static async #countsIn(report: CoverageReport): Promise<FileCount[]> {
    const proc = Bun.spawn(["git", "ls-files", "-z", "pkgs"], { cwd: CoverageRun.#root, stdout: "pipe" });
    const files = (await new Response(proc.stdout).text()).split("\0").filter(CoverageReport.isSource);
    return await Promise.all(
      files.map(async (file) => {
        const runs = [...(await report.linesOf(file)).values()];
        return { file, lines: runs.length, run: runs.filter(Boolean).length, isReported: report.isReported(file) };
      }),
    );
  }

  static async #touchedSince(base: string, report: CoverageReport): Promise<TouchedFile[]> {
    const changed = await ChangedLines.between(CoverageRun.#root, base, "HEAD");
    const files = [...changed].filter(([file]) => CoverageReport.isSource(file));
    return await Promise.all(
      files.map(async ([file, added]) => CoverageFloor.judge(file, added, await report.linesOf(file))),
    );
  }

  static #printUnder({ file, added, run, missed }: TouchedFile) {
    const problem = `Tests run ${run} of the ${added} lines of code this change adds to ${file}, less than half`;
    const places = `Not run: ${CoverageSummary.ranges(missed)}.`;
    const cure =
      "Add a test that runs them, or, where no machine of CI can, name the file in CoverageFloor.elsewhere with who does.";
    if (process.env.GITHUB_ACTIONS)
      console.info(`::error file=${file},line=${missed[0]}::${problem}. ${places} ${cure}`);
    else console.info(`${problem}. ${places}\n${cure}`);
  }
}

process.exit(await new CoverageRun().run(process.argv.slice(2)));
