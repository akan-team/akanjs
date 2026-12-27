import type { SqlDriverKind } from "../../../../test/conformance";
import { DrawnSeed } from "../drawn/DrawnSeed.fixture";
import type { WritersCase } from "./writersCase.fixture";
import { WritersDrawer } from "./WritersDrawer.fixture";
import type { Fault } from "./WritersJudge.fixture";
import { WritersMeeting } from "./WritersMeeting.fixture";
import { WritersShrinker } from "./WritersShrinker.fixture";
import type { WritersTable } from "./WritersTable.fixture";

export class WritersSeed {
  static readonly #own: { [kind in SqlDriverKind]: string } = { sqlite: "1-200", postgres: "1-60" };
  static readonly #mostTries = 1500;
  //? Which of two writes comes first is not in the seed, so a smaller case gets several chances to fail.
  static readonly #chances = 12;
  static readonly #turnsOfOne = 200;
  static readonly #file = "./service/predefinedAdaptor/sql/writers/severalWriters.conformance.test.ts";

  static groups(kind: SqlDriverKind) {
    return DrawnSeed.groups(WritersSeed.#own[kind], 100);
  }

  static async run(table: WritersTable, seeds: number[]) {
    const parted: [seed: number, fault: Fault][] = [];
    const asked = seeds.length > 1 ? seeds : seeds.flatMap((seed) => Array<number>(WritersSeed.#turnsOfOne).fill(seed));
    for (const seed of asked) {
      if (parted.at(-1)?.[0] === seed) continue;
      const fault = await WritersSeed.#faultOf(table, new WritersDrawer(seed).case());
      if (fault) parted.push([seed, fault]);
    }
    const [first, ...others] = parted;
    if (!first) return;
    const also = others.map(([seed, { what }]) => `Seed ${seed} too: ${what}`);
    throw new Error(["", await WritersSeed.#smallest(table, ...first), ...also].join("\n"));
  }

  static async #faultOf(table: WritersTable, drawn: WritersCase): Promise<Fault | null> {
    try {
      return await new WritersMeeting(table, drawn).fault();
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      return {
        what: `threw ${error.name}: ${error.message.replace(/\w*\d\w*/g, "…").slice(0, 80)}`,
        stack: error.stack,
      };
    }
  }

  static async #smallest(table: WritersTable, seed: number, first: Fault) {
    let tries = 0;
    let last = first;
    const fails = async (drawn: WritersCase) => {
      for (let chance = 0; chance < WritersSeed.#chances; chance++) {
        const fault = await WritersSeed.#faultOf(table, drawn);
        if (fault?.what !== first.what) continue;
        last = fault;
        return true;
      }
      return false;
    };
    const shrinker = new WritersShrinker(fails, () => ++tries > WritersSeed.#mostTries);
    const { writers, ...rest } = await shrinker.smallest(new WritersDrawer(seed).case());
    const { what, ...said } = last;
    return [
      `Seed ${seed} on ${table.kind}: ${what}`,
      `  the rows      ${JSON.stringify(rest)}`,
      ...writers.flatMap(({ server, steps }, writer) =>
        steps.map((step, idx) => `  writer ${writer}.${idx}    on server ${server} ${JSON.stringify(step)}`),
      ),
      ...Object.entries(said).map(([name, value]) => `  ${name.padEnd(13)} ${JSON.stringify(value)}`),
      `  Again         AKAN_TEST_SEEDS=${seed} bun test --isolate ${WritersSeed.#file}`,
    ].join("\n");
  }
}
