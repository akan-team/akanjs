import { afterAll, beforeAll, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { Any, Float, ID, Int } from "akanjs/base";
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
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { sqliteSince } from "../../../test/sqliteSince";
import { queryPlanOf, sentQueries, type SentQuery } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";

setDefaultTimeout(60_000);

const q = createDocumentQueryHelper();

class SaleInput extends via((f) => ({
  state: f(String).optional(),
  org: f(ID),
  amount: f(Int, { default: 0 }),
  weight: f(Float).optional(),
  loose: f(Any).optional(),
  tags: f([String]),
})) {}
class SaleObject extends via(SaleInput, () => ({})) {}
class SaleLight extends via(SaleObject, ["state"] as const, () => ({})) {}
class SaleFull extends via(SaleObject, SaleLight, () => ({})) {}
class SaleInsight extends via(SaleFull, (f) => ({
  count: f(Int, { default: 0, accumulate: {} }),
  openCount: f(Int, { default: 0, accumulate: { state: "open" } }),
  total: f(Int, { default: 0, accumulate: { $sum: "amount" } }),
  weighed: f(Float, { default: 0, accumulate: { $sum: "weight" } }),
  openTotal: f(Int, { default: 0, accumulate: { $sum: "amount", state: "open" } }),
})) {}
const saleConstant = ConstantRegistry.buildModel("saleRow", SaleInput, SaleObject, SaleFull, SaleLight, SaleInsight, {
  SaleInput,
  SaleObject,
  SaleFull,
  SaleLight,
  SaleInsight,
});
class SaleFilter extends from(SaleFull, () => ({ query: {}, sort: {} })) {}
class SaleDoc extends by(SaleFull) {}
class SaleModel extends into(SaleDoc, SaleFilter, saleConstant, () => ({})) {}
const saleDatabase = DatabaseRegistry.buildModel(
  "saleRow",
  SaleInput as unknown as DatabaseCls<InstanceType<typeof SaleInput>>,
  SaleDoc,
  SaleModel,
  SaleObject,
  SaleInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  SaleFilter,
);
const schema = new DocumentSchema()
  .index({ removedAt: 1, createdAt: -1, id: -1 })
  .index({ removedAt: 1, org: 1, createdAt: -1, id: -1 })
  .index({ removedAt: 1, state: 1, amount: 1, weight: 1, org: 1 }, { name: "bySums" })
  .index({ removedAt: 1, tags: 1 });

const states = ["open", "done", "done", "waiting", null, undefined, "Open", 5, true];
const numbers = [0, 1, 2, -7, 1.5, 0.1, 999_983, 9007199254740991, 1e21, 5.0];
//? What a script or an earlier version of the model may have left where a number is declared now.
const others = [null, undefined, "5", "", [], [3], { is: 1 }, false];

const rowCount = 3000;
const idOf = (idx: number) => idx.toString(16).padStart(24, "0");
type Held = (idx: number) => unknown;
const fill = async (driver: SqlDriver, count: number, amountOf: Held, weightOf: Held) => {
  const connection = driver.database.getConnection();
  await connection.execute(`DELETE FROM "saleRow"`);
  const batch = 500;
  const row = driver.kind === "postgres" ? "(?, ?, ?, ?, ?::text::jsonb)" : "(?, ?, ?, ?, ?)";
  await driver.database.transaction(async () => {
    const insert = driver.database
      .getConnection()
      .prepare(
        `INSERT INTO "saleRow" ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES ${new Array(batch).fill(row).join(", ")}`,
      );
    for (let at = 0; at < count; at += batch)
      await insert.run(
        ...Array.from({ length: batch }, (_, offset) => at + offset).flatMap((idx) => [
          idOf(idx),
          idx,
          idx,
          idx % 9 ? null : idx,
          JSON.stringify({
            state: states[idx % states.length],
            org: `o${idx % 40}`,
            amount: amountOf(idx),
            weight: weightOf(idx),
            loose: idx,
            tags: [`t${idx % 5}`],
          }),
        ]),
      );
  });
  if ("analyze" in driver.database) await driver.database.analyze();
};
const mixed: Held = (idx) => (idx % 4 ? (idx * 7919) % 1000 : [...numbers, ...others][(idx / 4) % 18]);
const small: Held = (idx) => (idx % 3 ? ((idx * 31) % 997) / 8 : [...others, 1, 0, 2.5][(idx / 3) % 11]);

const filters: DocumentQuery[] = [
  {},
  { state: "open" },
  q.empty("state"),
  { state: q.ne("done") },
  { state: q.notOneOf(["done", "open"]) },
  { state: q.oneOf(["open", "waiting"]) },
  { state: q.contains("o") },
  { amount: q.gte(500) },
  { amount: 1 },
  { amount: q.lt(3), state: "done" },
  { weight: q.between(1, 20) },
  { org: "o3" },
  { org: "o3", state: "open" },
  { org: q.ne("o3"), amount: q.gt(0) },
  { state: "nobody" },
  { tags: "t1" },
  { createdAt: q.gte(2900) },
  { createdAt: q.lt(2900), state: "open" },
  q.any({ state: "open" }, { amount: q.gte(900) }),
  q.not({ state: "done" }),
  q.missing("weight"),
];

/** The same choices on every run, each from the ones before. */
class Chance {
  #seed: number;
  constructor(seed: number) {
    this.#seed = seed;
  }
  below(limit: number) {
    this.#seed = (this.#seed + 0x6d2b79f5) | 0;
    const mixed = Math.imul(this.#seed ^ (this.#seed >>> 15), 1 | this.#seed);
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * limit);
  }
  of<Item>(items: readonly Item[]): Item {
    return items[this.below(items.length)];
  }
}
const conditionOf = (chance: Chance): DocumentQuery =>
  chance.of<() => DocumentQuery>([
    () => ({ state: chance.of(["open", "done", "Open", "gone"]) }),
    () => ({ state: q.ne(chance.of(["open", "done", "gone"])) }),
    () => ({ state: q.oneOf(["open", chance.of(["done", "waiting"])]) }),
    () => ({ state: q.notOneOf(["open", chance.of(["done", "waiting"])]) }),
    () => ({ state: q.contains(chance.of(["o", "ne", "z"])) }),
    () => ({ amount: q.gte(chance.below(1000)) }),
    () => ({ amount: q.lt(chance.below(1000)) }),
    () => ({ amount: chance.of([...numbers, 3, 700]) }),
    () => ({ weight: q.between(chance.below(40), 40 + chance.below(80)) }),
    () => ({ weight: q.ne(null) }),
    () => ({ org: q.ne(`o${chance.below(40)}`) }),
    () => ({ org: q.oneOf(["o1", "o2", `o${chance.below(40)}`]) }),
    () => ({ createdAt: q.gte(chance.below(rowCount)) }),
    () => q.any({ state: "open" }, conditionOf(chance)),
    () => q.not({ state: "done" }),
  ])();

const describeDriver = (kind: SqlDriverKind) => {
  describe(`an insight whose sums an index holds (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = new SqlDocumentStore(driver.database, saleConstant, saleDatabase, schema, driver.dialect);
      await store.ensure();
    });
    afterAll(async () => {
      await driver?.close();
    });

    const plainly = async <T>(run: () => Promise<T>) => {
      if (!("readsIndexOnly" in driver.database)) return await run();
      const spy = spyOn(driver.database, "readsIndexOnly").mockResolvedValue(false);
      try {
        return await run();
      } finally {
        spy.mockRestore();
      }
    };
    const answers = async (query: DocumentQuery) => ({
      ...(await store.insight(query)),
      sum: await store.sum("amount", query),
      loose: await store.sum("loose", query),
    });
    const readFrom = (sent: SentQuery[]) =>
      sent.map(({ sql }) => (sql.includes(`AS "exact"`) ? "index" : "documents")).join(", ");

    test("the numbers are those of the documents, whatever is stored in the added field", async () => {
      await fill(driver, rowCount, mixed, small);
      for (const query of filters)
        expect([query, await answers(query)]).toEqual([query, await plainly(() => answers(query))]);
      if (kind === "postgres") return;
      const sent = await sentQueries(driver, async () => await store.insight({ state: q.ne("lost") }));
      expect(readFrom(sent)).toBe("index");
      expect(await queryPlanOf(driver, sent[0])).toContain(
        sqliteSince("3.46.0") ? "USING COVERING INDEX bySums" : "USING INDEX bySums",
      );
    });

    test("any filter adds up what its documents add up to", async () => {
      await fill(driver, rowCount, (idx) => (idx % 1300 ? mixed(idx) : true), small);
      const chance = new Chance(16);
      for (let round = 0; round < 200; round++) {
        const query = q.all(...Array.from({ length: 1 + chance.below(3) }, () => conditionOf(chance)));
        expect([query, await answers(query)]).toEqual([query, await plainly(() => answers(query))]);
      }
    });

    if (kind === "postgres") return;

    test("a stored `true` is no 1", async () => {
      await fill(driver, rowCount, (idx) => (idx % 700 ? mixed(idx) : true), small);
      for (const query of filters)
        expect([query, await answers(query)]).toEqual([query, await plainly(() => answers(query))]);
      const readOf = async (query: DocumentQuery) =>
        readFrom(await sentQueries(driver, async () => await store.insight(query)));
      expect(await readOf({ state: q.ne("gone") })).toBe("index, documents");
      expect(await readOf({ amount: q.gt(1), state: q.ne("gone") })).toBe("index");
    });

    test("with many ones the documents are read", async () => {
      await fill(driver, 18_000, () => 1, small);
      const sent = await sentQueries(driver, async () => {
        const query = { state: q.ne("lost") };
        expect(await store.sum("amount", query)).toBe(await plainly(async () => await store.sum("amount", query)));
      });
      expect(readFrom(sent)).toBe("index, documents, documents");
    });

    test("an answer is kept until something is written", async () => {
      await fill(driver, rowCount, mixed, small);
      const query = { state: q.ne("kept") };
      const before = await store.sum("amount", query);
      for (let idx = 0; idx < 3; idx++) expect(await store.sum("amount", query)).toBe(before);
      await store.create({ state: "open", org: "o1", amount: 12, tags: [] });
      expect(await store.sum("amount", query)).toBe(before + 12);
      await store.create({ state: "open", org: "o1", amount: true, tags: [] } as never);
      expect(await store.sum("amount", query)).toBe(before + 12);
    });

    test("a field no index holds, or an index that leads to more rows, reads as before", async () => {
      const documents = [
        async () => await store.sum("loose", { state: q.ne("lost") }),
        async () => await store.insight({ tags: "t1" }),
        async () => await store.insight({ createdAt: q.gte(2900) }),
        async () => await store.insight({ org: "o3" }),
      ];
      for (const run of documents) expect(readFrom(await sentQueries(driver, run))).not.toContain("index");
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("sql indexed sum")) describeDriver(kind);
