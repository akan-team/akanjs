export interface SpeedRound {
  suite: string;
  side: string;
  round: number;
  p50: number;
  p99: number;
  failed: number;
  /** CPU seconds for 1,000 answers, of the process on the port and of those it started. */
  front: number;
  behind: number;
}

export interface Spread {
  median: number;
  low: number;
  high: number;
}

type Measure = "p50" | "p99" | "front" | "behind" | "total";

export class SpeedReport {
  static readonly #columns: [Measure, string, number][] = [
    ["p50", "p50 ms", 2],
    ["p99", "p99 ms", 2],
    ["front", "CPU s/1,000, on the port", 3],
    ["behind", "CPU s/1,000, behind it", 3],
    ["total", "CPU s/1,000, all", 3],
  ];

  static of(rounds: SpeedRound[]): string {
    const lines = [
      `| Case | Server | ${SpeedReport.#columns.map(([, title]) => title).join(" | ")} | Failed |`,
      `|---|---|${SpeedReport.#columns.map(() => "---|").join("")}---|`,
    ];
    for (const [suite, ofSuite] of Map.groupBy(rounds, ({ suite }) => suite))
      for (const [side, ofSide] of Map.groupBy(ofSuite, ({ side }) => side)) {
        const cells = SpeedReport.#columns.map(([measure, , digits]) => SpeedReport.#cell(ofSide, measure, digits));
        const failed = ofSide.reduce((total, round) => total + round.failed, 0);
        lines.push(`| ${suite} | ${side} | ${cells.join(" | ")} | ${failed} |`);
      }
    return lines.join("\n");
  }

  /** The middle round, and the lowest and highest one: a difference inside that spread is no difference. */
  static #cell(rounds: SpeedRound[], measure: Measure, digits: number) {
    const values = rounds.map((round) => (measure === "total" ? round.front + round.behind : round[measure]));
    const { median, low, high } = SpeedReport.spreadOf(values);
    return `${median.toFixed(digits)} (${low.toFixed(digits)}–${high.toFixed(digits)})`;
  }

  static spreadOf(values: number[]): Spread {
    const sorted = values.toSorted((a, b) => a - b);
    const middle = sorted.length / 2;
    const median = ((sorted[Math.ceil(middle) - 1] ?? Number.NaN) + (sorted[Math.floor(middle)] ?? Number.NaN)) / 2;
    return { median, low: sorted[0] ?? Number.NaN, high: sorted.at(-1) ?? Number.NaN };
  }
}
