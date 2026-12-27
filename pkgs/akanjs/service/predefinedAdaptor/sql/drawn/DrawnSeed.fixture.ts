import type { SqlDriver, SqlDriverKind } from "../../../../test/conformance";
import { CaseDrawer } from "./CaseDrawer.fixture";
import { CaseRun, type Difference } from "./CaseRun.fixture";
import { CaseShrinker } from "./CaseShrinker.fixture";
import type { DrawnCase } from "./drawnCase.fixture";

export class DrawnSeed {
  static readonly #own: { [kind in SqlDriverKind]: string } = { sqlite: "1-400", postgres: "1-100" };
  static readonly #together = 50;
  static readonly #mostTries = 600;
  static readonly #mostChars = 2000;
  static readonly #file = "./service/predefinedAdaptor/sql/drawn/drawnDatabase.conformance.test.ts";
  readonly #driver: SqlDriver;
  readonly #seed: number;
  readonly #case: DrawnCase;

  constructor(driver: SqlDriver, seed: number) {
    this.#driver = driver;
    this.#seed = seed;
    this.#case = new CaseDrawer(seed).case();
  }

  /** The seeds to run, `together` at a time: `AKAN_TEST_SEEDS` names one (`17`) or a range (`1-5000`), else its `own`. */
  static groups(own: string, together: number): number[][] {
    const asked = process.env.AKAN_TEST_SEEDS?.trim() || own;
    const [, first, last = first] = /^(\d+)(?:-(\d+))?$/.exec(asked) ?? [];
    const seeds = Array.from({ length: Number(last) - Number(first) + 1 || 0 }, (_, idx) => Number(first) + idx);
    if (!seeds.length) throw new Error(`AKAN_TEST_SEEDS is a seed (17) or a range of seeds (1-5000), not "${asked}"`);
    return Array.from({ length: Math.ceil(seeds.length / together) }, (_, idx) =>
      seeds.slice(idx * together, (idx + 1) * together),
    );
  }

  static groupsOn(kind: SqlDriverKind) {
    return DrawnSeed.groups(DrawnSeed.#own[kind], DrawnSeed.#together);
  }

  static async run(driver: SqlDriver, seeds: number[]) {
    const parted: [seed: DrawnSeed, difference: Difference][] = [];
    for (const seed of seeds) {
      const drawn = new DrawnSeed(driver, seed);
      const difference = await drawn.#differenceIn(drawn.#case);
      if (difference) parted.push([drawn, difference]);
    }
    const [first, ...others] = parted;
    if (!first) return;
    const also = others.map(([drawn, { what }]) => `Seed ${drawn.#seed} parts too, ${what}`);
    throw new Error(["", await first[0].#smallest(first[1]), ...also].join("\n"));
  }

  async #smallest(first: Difference): Promise<string> {
    let tries = 0;
    const shrinker = new CaseShrinker(
      async (smaller) => (await this.#differenceIn(smaller))?.what === first.what,
      () => ++tries > DrawnSeed.#mostTries,
    );
    const smallest = await shrinker.smallest(this.#case);
    return this.#textOf(smallest, (await this.#differenceIn(smallest)) ?? first);
  }

  async #differenceIn(drawn: DrawnCase): Promise<Difference | null> {
    try {
      return await new CaseRun(this.#driver, drawn).run();
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      const what = `threw ${error.name}: ${error.message.replace(/\w*\d\w*/g, "…").slice(0, 80)}`;
      return { step: null, what, reference: null, database: error.stack ?? error.message };
    }
  }

  #textOf({ steps, ...table }: DrawnCase, { step, what, reference, database }: Difference) {
    const shown = (value: unknown) => (JSON.stringify(value) ?? "nothing").slice(0, DrawnSeed.#mostChars);
    return [
      `Seed ${this.#seed} on ${this.#driver.kind}, ${what}:`,
      `  the table     ${shown(table)}`,
      ...steps.map((each, idx) => `  step ${idx + 1}        ${shown(each)}`),
      `  parts at      ${shown(step)}`,
      `  the model     ${shown(reference)}`,
      `  the database  ${shown(database)}`,
      `  Again         AKAN_TEST_SEEDS=${this.#seed} bun test --isolate ${DrawnSeed.#file}`,
    ].join("\n");
  }
}
