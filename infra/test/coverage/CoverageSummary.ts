import type { TouchedFile } from "./CoverageFloor";

export interface FileCount {
  file: string;
  lines: number;
  run: number;
  isReported: boolean;
}

/** What a run's coverage says to a reader: one table by package, and beneath it what to look at. */
export class CoverageSummary {
  static readonly #package = /^pkgs\/((?:@[^/]+\/)?[^/]+)\//;
  static readonly #leastTested = 15;

  static markdown(files: FileCount[], touched: TouchedFile[] | null) {
    const packages = Map.groupBy(files, ({ file }) => CoverageSummary.#package.exec(file)?.[1] ?? file);
    const rows = [...packages].sort(([left], [right]) => (left < right ? -1 : 1));
    return [
      "## Coverage",
      "",
      "| Package | Code lines | Run by a test | Files no test loads |",
      "| --- | ---: | ---: | ---: |",
      ...rows.map(([name, counts]) => CoverageSummary.#row(name, counts)),
      CoverageSummary.#row("**All**", files),
      "",
      ...(touched ? CoverageSummary.#touched(touched) : []),
      ...CoverageSummary.#least(files),
      "",
    ].join("\n");
  }

  static ranges(lines: number[]) {
    const ranges: [from: number, to: number][] = [];
    for (const line of lines) {
      const last = ranges.at(-1);
      if (last && line === last[1] + 1) last[1] = line;
      else ranges.push([line, line]);
    }
    return ranges.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(", ");
  }

  static #row(name: string, files: FileCount[]) {
    const lines = CoverageSummary.#sum(files, ({ lines }) => lines);
    const run = CoverageSummary.#sum(files, ({ run }) => run);
    const unloaded = files.filter(({ isReported, lines }) => !isReported && lines);
    const unloadedLines = CoverageSummary.#sum(unloaded, ({ lines }) => lines);
    const never = unloaded.length ? `${unloaded.length} (${unloadedLines.toLocaleString("en")} lines)` : "0";
    return `| ${name} | ${lines.toLocaleString("en")} | ${CoverageSummary.#share(run, lines)} | ${never} |`;
  }

  static #touched(touched: TouchedFile[]) {
    const added = CoverageSummary.#sum(touched, ({ added }) => added);
    const run = CoverageSummary.#sum(touched, ({ run }) => run);
    const missing = touched.filter(({ missed }) => missed.length).sort((a, b) => b.missed.length - a.missed.length);
    if (!added) return ["This pull request adds no line of code to the packages.", ""];
    return [
      `This pull request adds ${added} lines of code to the packages, and tests run ${CoverageSummary.#share(run, added)} of them.`,
      "",
      ...CoverageSummary.#folded(
        "New lines no test runs",
        missing.map(
          ({ file, added, missed, isUnder }) =>
            `- ${isUnder ? "**under the floor** " : ""}\`${file}\`: ${missed.length} of ${added}, at ${CoverageSummary.ranges(missed)}`,
        ),
      ),
    ];
  }

  static #least(files: FileCount[]) {
    const least = files
      .filter(({ lines, run }) => run < lines)
      .sort((a, b) => b.lines - b.run - (a.lines - a.run))
      .slice(0, CoverageSummary.#leastTested);
    return CoverageSummary.#folded(
      "Files with the most lines no test runs",
      least.map(({ file, lines, run }) => `- \`${file}\`: ${lines - run} of ${lines}`),
    );
  }

  static #folded(title: string, items: string[]) {
    return items.length ? [`<details><summary>${title}</summary>`, "", ...items, "", "</details>", ""] : [];
  }

  static #share(run: number, lines: number) {
    //? Down, so that 100% means every line.
    return lines ? `${(Math.floor((1000 * run) / lines) / 10).toFixed(1)}%` : "–";
  }

  static #sum<T>(items: T[], valueOf: (item: T) => number) {
    return items.reduce((sum, item) => sum + valueOf(item), 0);
  }
}
