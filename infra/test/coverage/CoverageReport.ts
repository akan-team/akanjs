import { existsSync } from "node:fs";
import path from "node:path";
import { CodeLines } from "./CodeLines";

/** The code lines of one file, and whether a test ran each. */
export type LineRuns = ReadonlyMap<number, boolean>;

/** Every coverage report of a run as one: a line counts as run when any suite, in any process, ran it. */
export class CoverageReport {
  //? Tests and what only they load, benchmarks, what `akan create-*` copies out, and scripts a developer runs.
  static readonly #notSource =
    /\.(test|spec|fixture|bench)\.tsx?$|\.d\.ts$|\/(test|__fixtures__|templates|csrE2e|integration|examples|scripts)\//;
  readonly #root: string;
  readonly #lines = new Map<string, Map<number, boolean>>();
  readonly #missedByChildren = new Map<string, Set<number>>();

  constructor(root: string) {
    this.#root = root;
  }

  static isSource(file: string) {
    return /^pkgs\/.+\.tsx?$/.test(file) && !CoverageReport.#notSource.test(file);
  }

  static async read(root: string, reportsDir: string) {
    const report = new CoverageReport(root);
    if (!existsSync(reportsDir)) return report;
    for (const file of new Bun.Glob("**/*.{info,json}").scanSync({ cwd: reportsDir })) {
      const text = await Bun.file(path.join(reportsDir, file)).text();
      if (file.endsWith(".json")) report.addChild(JSON.parse(text) as { [file: string]: string });
      else report.addLcov(text, CoverageReport.#packageOf(file.replaceAll(path.sep, "/")));
    }
    return report;
  }

  //? Bun writes the paths relative to where the suite ran. `akan test` and the conformance run keep that folder in the
  //? path of the report, below the name of the artifact it came in.
  static #packageOf(file: string) {
    return /(?:^|\/)((?:pkgs|libs|apps)\/(?:@[^/]+\/)?[^/]+)\//.exec(file)?.[1] ?? "";
  }

  get isEmpty() {
    return !this.#lines.size && !this.#missedByChildren.size;
  }

  addLcov(text: string, cwd: string) {
    let lines = new Map<number, boolean>();
    for (const row of text.split("\n")) {
      if (row.startsWith("SF:")) {
        const file = path.posix.normalize(path.posix.join(cwd, row.slice(3).trim().replaceAll("\\", "/")));
        lines = this.#lines.get(file) ?? new Map<number, boolean>();
        this.#lines.set(file, lines);
      } else if (row.startsWith("DA:")) {
        const [line = 0, hits = 0] = row.slice(3).split(",").map(Number);
        lines.set(line, lines.get(line) === true || hits > 0);
      }
    }
  }

  /** What childCoverage.preload.ts wrote: the lines of each file one process loaded and did not run. */
  addChild(missedByFile: { [file: string]: string }) {
    for (const [file, ranges] of Object.entries(missedByFile)) {
      const missed = CoverageReport.#linesIn(ranges);
      const before = this.#missedByChildren.get(file);
      this.#missedByChildren.set(file, before ? new Set([...before].filter((line) => missed.has(line))) : missed);
    }
  }

  isReported(file: string) {
    return this.#lines.has(file) || this.#missedByChildren.has(file);
  }

  async linesOf(file: string): Promise<LineRuns> {
    const measured = this.#lines.get(file);
    const missed = this.#missedByChildren.get(file);
    if (measured && !missed) return measured;
    const code = measured ? [...measured.keys()] : await CodeLines.of(path.join(this.#root, file));
    return new Map([...code].map((line) => [line, measured?.get(line) === true || (!!missed && !missed.has(line))]));
  }

  static #linesIn(ranges: string) {
    const lines = new Set<number>();
    for (const range of ranges.split(",").filter(Boolean)) {
      const [from = 0, to = from] = range.split("-").map(Number);
      for (let line = from; line <= to; line++) lines.add(line);
    }
    return lines;
  }
}
