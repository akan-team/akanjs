import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentQueryHelper,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { ListWays } from "./ListWays";
import type { SentQuery } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { SqliteDatabase } from "./SqliteDatabase";
import { SqliteSteps } from "./sqliteSteps.fixture";
import type { DocumentDatabaseOwner, SortOption } from "./types";

const q = createDocumentQueryHelper();

class LineInput extends via((f) => ({
  room: f(ID),
  phase: f(String),
  score: f(Int),
  note: f(String).optional(),
  parent: f(ID).optional(),
  chain: f(ID).optional(),
  half: f(ID).optional(),
  assignee: f(ID).optional(),
  gone: f(String).optional(),
})) {}
class LineObject extends via(LineInput, () => ({})) {}
class LightLine extends via(LineObject, ["room"] as const, () => ({})) {}
class Line extends via(LineObject, LightLine, () => ({})) {}
class LineInsight extends via(Line, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const constant = ConstantRegistry.buildModel("randomLine", LineInput, LineObject, Line, LightLine, LineInsight, {
  LineInput,
  LineObject,
  Line,
  LightLine,
  LineInsight,
});
class LineFilter extends from(Line, () => ({ query: {}, sort: {} })) {}
class LineDoc extends by(Line) {}
class LineModel extends into(LineDoc, LineFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "randomLine",
  LineInput as unknown as DatabaseCls<InstanceType<typeof LineInput>>,
  LineDoc,
  LineModel,
  LineObject,
  LineInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  LineFilter,
);

const rowCount = 12_000;
const fill = `INSERT INTO "randomLine" ("id", "createdAt", "updatedAt", "removedAt", "_doc")
  WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${rowCount - 1})
  SELECT printf('%024x', i * 7919 % 1000003), i, i, iif(i % 40 = 39, i, NULL), json_patch('{}', json_object(
    'room', 'r' || (i / 5 % 20),
    'phase', iif(i * 17 % 100 < 60, 'open', iif(i * 17 % 100 < 99, 'done', 'held')),
    'score', i * 7919 % 100003,
    'parent', iif(i % 12, NULL, 'p' || (i / 72)),
    'chain', iif(i % 8, NULL, 'c' || (i / 24)),
    'half', iif(i * 31 % 10 < 5, NULL, 'h' || (i * 13 % 200)),
    'assignee', iif(i * 29 % 100 < 1, NULL, 'a' || (i % 50)),
    'gone', iif(i % 1000, NULL, 'g' || (i / 1000 % 3))))
  FROM n`;
const valueOf: Record<string, (dice: Dice) => string> = {
  room: (dice) => `r${dice.below(20)}`,
  phase: (dice) => dice.one(["open", "done", "held"]),
  parent: (dice) => `p${dice.below(rowCount / 72)}`,
  chain: (dice) => `c${dice.below(rowCount / 24)}`,
  half: (dice) => `h${dice.below(200)}`,
  assignee: (dice) => `a${dice.below(50)}`,
  gone: (dice) => `g${dice.below(3)}`,
};
const optional = ["parent", "chain", "half", "assignee", "gone"];

class Dice {
  #state: number;
  constructor(seed: number) {
    this.#state = seed;
  }
  below(count: number) {
    this.#state = (Math.imul(this.#state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((this.#state / 2 ** 32) * count);
  }
  one<T>(of: readonly T[]): T {
    return of[this.below(of.length)] as T;
  }
  some<T>(count: number, make: () => T): T[] {
    return Array.from({ length: count }, make);
  }
}

const schemaOf = (dice: Dice) => {
  const schema = new DocumentSchema();
  if (dice.below(2)) schema.index({ removedAt: 1, createdAt: -1, id: -1 });
  const leads = new Set([
    "room",
    ...dice.some(3 + dice.below(4), () => dice.one([...optional, ...optional, "phase", "score"])),
  ]);
  for (const lead of leads) {
    const second: SortOption = dice.below(4) ? {} : { [dice.one([...optional, "room", "score"])]: 1 };
    const order: SortOption = dice.below(4) ? { createdAt: dice.one([1, -1]) } : {};
    const where = dice.below(6) ? undefined : { [dice.one(optional)]: dice.one([q.eq(null), q.ne(null)]) };
    schema.index({ removedAt: 1, [lead]: 1, ...second, ...order }, { name: `by_${lead}`, where } as never);
  }
  return schema;
};

/** `asked` has the fields every row that comes so far was asked by, which are not asked again. */
const partOf = (dice: Dice, fields: string[], asked: Set<string>, depth: number): DocumentQuery => {
  const kind = depth ? dice.below(10) : 0;
  if (kind > 5) return q.any(...dice.some(2, () => partOf(dice, fields, new Set(asked), depth - 1)));
  if (kind > 2) return q.all(...dice.some(2, () => partOf(dice, fields, asked, depth - 1)));
  const field = dice.one([...fields.filter((one) => !asked.has(one)), "score"]);
  asked.add(field);
  if (field === "score") return { score: dice.one([q.gte(98_000), q.lt(dice.below(100_000)), q.between(5000, 5500)]) };
  if (optional.includes(field) && dice.below(2)) return dice.one([q.empty(field), { [field]: q.eq(null) }]);
  const value = () => valueOf[field]?.(dice);
  return {
    [field]: dice.one([value(), value(), value(), q.oneOf([value(), null, value()]), q.ne(value()), q.ne(null)]),
  } as DocumentQuery;
};
const filterOf = (dice: Dice) => {
  const fields = dice.some(3, () => dice.one([...optional, ...Object.keys(valueOf)]));
  const field = dice.one(["room", "room", "phase", "assignee", "half"]);
  const asked = new Set([field]);
  const parts = dice.some(1 + dice.below(2), () => partOf(dice, fields, asked, 3));
  return q.all({ [field]: valueOf[field]?.(dice) } as DocumentQuery, ...parts);
};

/** What `run` would send, where only the looks of a list for its way are answered. */
const askedBy = async (sqlite: SqliteDatabase, run: () => Promise<unknown>) => {
  const sent: SentQuery[] = [];
  const client = sqlite.getConnection();
  const connected = spyOn(sqlite as DocumentDatabaseOwner, "getConnection").mockReturnValue({
    execute: (sql, params) => client.execute(sql, params),
    close: () => client.close(),
    prepare: (sql) => {
      const note = (params: unknown[]) => sent.push({ sql, params });
      return {
        heldMs: 0,
        run: async (...params) => void note(params),
        all: async (...params) => {
          note(params);
          return [];
        },
        get: async (...params) => {
          note(params);
          return await client.prepare(sql).get(...params);
        },
      };
    },
  });
  const ways = spyOn(ListWays.prototype, "of").mockReturnValue(null);
  await run().finally(() => {
    connected.mockRestore();
    ways.mockRestore();
  });
  return sent;
};

describe.skipIf(!SqliteSteps.isAvailable)("random filters over random indexes (sqlite)", () => {
  let driver: SqlDriver | undefined;
  afterEach(async () => {
    await driver?.close();
  });

  //? Seeds that each met a mistake `EmptyFields` once made: a value hidden with its field, a partial index overlooked, a
  //? stretch or the sides of a `q.any()` taken for the read that is left, an empty field looked for behind another one or
  //? counted by no index.
  test.each([6, 12, 17, 46, 80, 149, 222])(
    "no filter takes several times the steps it takes with no field counted (seed %i)",
    async (seed) => {
      driver = await ConformanceEnv.openSqlDriver("sqlite");
      const sqlite = driver.database as SqliteDatabase;
      const dice = new Dice(seed);
      const store = new SqlDocumentStore(sqlite, constant, database, schemaOf(dice), driver.dialect);
      await store.ensure();
      await sqlite.getConnection().execute(fill);
      await sqlite.analyze();
      const copy = `${sqlite.config.filePath}.copy`;
      await sqlite.getConnection().execute(`VACUUM INTO '${copy}'`);
      const steps = new SqliteSteps(copy);
      const slower: string[] = [];
      let compared = 0;
      for (let count = 0; count < 900; count++) {
        const query = filterOf(dice);
        const sort = dice.one<SortOption>([undefined, undefined, { createdAt: 1 }, { score: -1 }]);
        const read = dice.one([
          () => store.find(query, { limit: 20, sort }),
          () => store.find(query, { sort }),
          () => store.group(query, { by: ["phase"] }),
          () => store.updateOneByQuery(query, { note: "x" }),
        ]);
        const now = await askedBy(sqlite, read);
        const uncounted = spyOn(sqlite, "countedIndexesOf").mockReturnValue([]);
        const before = await askedBy(sqlite, read);
        uncounted.mockRestore();
        if (Bun.deepEquals(now, before)) continue;
        compared++;
        const [taken, usual] = [steps.of(now), steps.of(before)];
        if (taken > usual * 3 + 1500) slower.push(`${usual} -> ${taken}: ${JSON.stringify(query)}`);
      }
      steps.close();
      expect(slower).toEqual([]);
      expect(compared).toBeGreaterThan(20);
    },
    30_000,
  );
});
