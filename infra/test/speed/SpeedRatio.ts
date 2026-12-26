import { SpeedReport, type SpeedRound, type Spread } from "./SpeedReport";

/** The same kind of server of two builds, by the names their rounds have. */
export interface SpeedPair {
  server: string;
  before: string;
  after: string;
}

export interface SpeedRatioRow {
  suite: string;
  server: string;
  p50: Spread;
  cpu: Spread;
}

/** How many times the first build's cost the second one's is. */
export class SpeedRatio {
  //? The slow tail is left out: on a hosted runner it is whatever else the machine did.
  static readonly #judged: ["p50" | "cpu", string][] = [
    ["p50", "p50"],
    ["cpu", "CPU time"],
  ];

  //* The two answered one after the other in a round, so a round's own ratio leaves out how slow the machine was then.
  static of(rounds: SpeedRound[], pairs: SpeedPair[]): SpeedRatioRow[] {
    return [...Map.groupBy(rounds, ({ suite }) => suite)].flatMap(([suite, ofSuite]) =>
      pairs.map(({ server, before, after }) => {
        const together = ofSuite.flatMap((first) => {
          const second = ofSuite.find(({ side, round }) => side === after && round === first.round);
          return first.side === before && second ? [{ first, second }] : [];
        });
        const ratioOf = (costOf: (round: SpeedRound) => number) =>
          SpeedReport.spreadOf(together.map(({ first, second }) => costOf(second) / costOf(first)));
        return { suite, server, p50: ratioOf(({ p50 }) => p50), cpu: ratioOf(({ front, behind }) => front + behind) };
      }),
    );
  }

  static table(rows: SpeedRatioRow[], limit: number): string {
    const cell = ({ median, low, high }: Spread) => {
      const middle = median > limit ? `**${median.toFixed(2)}**` : median.toFixed(2);
      return `${middle} (${low.toFixed(2)}–${high.toFixed(2)})`;
    };
    return [
      `| Case | Server | ${SpeedRatio.#judged.map(([, title]) => title).join(" | ")} |`,
      `|---|---|${SpeedRatio.#judged.map(() => "---|").join("")}`,
      ...rows.map((row) => {
        const cells = SpeedRatio.#judged.map(([measure]) => cell(row[measure]));
        return `| ${row.suite} | ${row.server} | ${cells.join(" | ")} |`;
      }),
    ].join("\n");
  }

  /** What costs more than the limit allows, a sentence each. */
  static beyond(rows: SpeedRatioRow[], limit: number): string[] {
    return rows.flatMap((row) =>
      SpeedRatio.#judged
        .filter(([measure]) => row[measure].median > limit)
        .map(([measure, title]) => `${row.suite}, ${row.server}: ${title} is ${row[measure].median.toFixed(2)} times`),
    );
  }
}
