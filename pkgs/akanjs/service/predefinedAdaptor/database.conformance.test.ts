import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { Any, dayjs, Int } from "akanjs/base";
import { Logger } from "akanjs/common";
import { type ConstantModel, ConstantRegistry, InputParser, via } from "akanjs/constant";
import {
  by,
  createDocumentId,
  createDocumentQueryHelper,
  createDocumentUpdateHelper,
  type DatabaseCls,
  type DatabaseModel,
  DatabaseRegistry,
  DataLoader,
  type DocumentQuery,
  DocumentSchema,
  from,
  into,
  NoDocumentError,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind, type SqlDriverOptions } from "../../test/conformance";
import type { Adaptor, AdaptorCls } from "../adapt";
import { getDefaultInjectRegistry, InjectInfo } from "../injectInfo";
import { serve } from "../serve";
import { SqlDocumentStore } from "./database.adaptor";
import { DatabaseAdaptorRole } from "./role.adaptor";
import { PreparedStatements } from "./sql/PreparedStatements";
import { evenPace } from "./sql/rowPace.fixture";
import { queryPlanOf, sentQueries, sentStatements } from "./sql/sentStatements.fixture";
import type { AkanSqlClient } from "./sql/types";
import { descriptorHash } from "./sql/values";

// Every case states the SQLite answer, the contract live sync's in-memory evaluator is pinned to. A known divergence is
// `test.failingIf(<driver>)` with its `local/database-modes/` id; fixing it turns the case red, the cue to drop it.

const q = createDocumentQueryHelper();

class ConfInput extends via((f) => ({
  title: f(String, { text: "title" }),
  status: f(String, { default: "active" }),
  score: f(Int, { default: 0 }),
  rank: f(Int).optional(),
  note: f(String).optional(),
  meta: f(Any, { default: () => ({}) }),
  tags: f([String], { default: [] }),
  brief: f(String, { default: "" }),
})) {}
class ConfObject extends via(ConfInput, () => ({})) {}
class ConfLight extends via(ConfObject, ["title"] as const, () => ({})) {}
class ConfFull extends via(ConfObject, ConfLight, () => ({})) {}
class ConfInsight extends via(ConfFull, (f) => ({
  count: f(Int, { default: 0, accumulate: {} }),
  scoreSum: f(Int, { default: 0, accumulate: { $sum: "score" } }),
  activeScoreSum: f(Int, { default: 0, accumulate: { $sum: "score", status: "active" } }),
})) {}
const confConstant = ConstantRegistry.buildModel(
  "dialectConf",
  ConfInput,
  ConfObject,
  ConfFull,
  ConfLight,
  ConfInsight,
  {
    ConfInput,
    ConfObject,
    ConfFull,
    ConfLight,
    ConfInsight,
  },
);
class ConfFilter extends from(ConfFull, () => ({ query: {}, sort: {} })) {}
class ConfDoc extends by(ConfFull) {}
class ConfModel extends into(ConfDoc, ConfFilter, confConstant, () => ({})) {}
const confDatabase = DatabaseRegistry.buildModel(
  "dialectConf",
  ConfInput as unknown as DatabaseCls<InstanceType<typeof ConfInput>>,
  ConfDoc,
  ConfModel,
  ConfObject,
  ConfInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  ConfFilter,
);

const longField = "aDeliberatelyLongFieldNameThatPushesTheIndexNamePastSixtyThreeBytes";
class IdxInput extends via((f) => ({ [longField]: f(String, { default: "" }) })) {}
class IdxObject extends via(IdxInput, () => ({})) {}
class IdxLight extends via(IdxObject, [longField] as const, () => ({})) {}
class IdxFull extends via(IdxObject, IdxLight, () => ({})) {}
class IdxInsight extends via(IdxFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const idxConstant = ConstantRegistry.buildModel("idxConf", IdxInput, IdxObject, IdxFull, IdxLight, IdxInsight, {
  IdxInput,
  IdxObject,
  IdxFull,
  IdxLight,
  IdxInsight,
});
class IdxFilter extends from(IdxFull, () => ({ query: {}, sort: {} })) {}
class IdxDoc extends by(IdxFull) {}
class IdxModel extends into(IdxDoc, IdxFilter, idxConstant, () => ({})) {}
const idxDatabase = DatabaseRegistry.buildModel(
  "idxConf",
  IdxInput as unknown as DatabaseCls<InstanceType<typeof IdxInput>>,
  IdxDoc,
  IdxModel,
  IdxObject,
  IdxInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  IdxFilter,
);

class UniqueInput extends via((f) => ({ label: f(String), code: f(String).optional() })) {}
class UniqueObject extends via(UniqueInput, () => ({})) {}
class UniqueLight extends via(UniqueObject, ["label"] as const, () => ({})) {}
class UniqueFull extends via(UniqueObject, UniqueLight, () => ({})) {}
class UniqueInsight extends via(UniqueFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const uniqueConstant = ConstantRegistry.buildModel(
  "uniqueConf",
  UniqueInput,
  UniqueObject,
  UniqueFull,
  UniqueLight,
  UniqueInsight,
  { UniqueInput, UniqueObject, UniqueFull, UniqueLight, UniqueInsight },
);
class UniqueFilter extends from(UniqueFull, () => ({ query: {}, sort: {} })) {}
class UniqueDoc extends by(UniqueFull) {}
class UniqueModel extends into(UniqueDoc, UniqueFilter, uniqueConstant, () => ({})) {}
const uniqueDatabase = DatabaseRegistry.buildModel(
  "uniqueConf",
  UniqueInput as unknown as DatabaseCls<InstanceType<typeof UniqueInput>>,
  UniqueDoc,
  UniqueModel,
  UniqueObject,
  UniqueInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  UniqueFilter,
);

class FrozenInput extends via((f) => ({ label: f(String), kind: f(String, { immutable: true }) })) {}
class FrozenObject extends via(FrozenInput, () => ({})) {}
class FrozenLight extends via(FrozenObject, ["label"] as const, () => ({})) {}
class FrozenFull extends via(FrozenObject, FrozenLight, () => ({})) {}
class FrozenInsight extends via(FrozenFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const frozenConstant = ConstantRegistry.buildModel(
  "frozenConf",
  FrozenInput,
  FrozenObject,
  FrozenFull,
  FrozenLight,
  FrozenInsight,
  { FrozenInput, FrozenObject, FrozenFull, FrozenLight, FrozenInsight },
);
class FrozenFilter extends from(FrozenFull, () => ({ query: {}, sort: {} })) {}
class FrozenDoc extends by(FrozenFull) {}
class FrozenModel extends into(FrozenDoc, FrozenFilter, frozenConstant, () => ({})) {}
const frozenDatabase = DatabaseRegistry.buildModel(
  "frozenConf",
  FrozenInput as unknown as DatabaseCls<InstanceType<typeof FrozenInput>>,
  FrozenDoc,
  FrozenModel,
  FrozenObject,
  FrozenInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  FrozenFilter,
);

class VaultInput extends via((f) => ({
  label: f(String),
  status: f(String, { default: "open" }),
  hits: f(Int, { default: 0 }),
  brief: f(String, { default: "" }),
  hint: f.hidden(String, { default: "" }),
  aliases: f([String]).optional(),
  note: f(String).optional(),
  token: f.secret(String).optional(),
})) {}
class VaultObject extends via(VaultInput, () => ({})) {}
class VaultLight extends via(VaultObject, ["label"] as const, () => ({})) {}
class VaultFull extends via(VaultObject, VaultLight, () => ({})) {}
class VaultInsight extends via(VaultFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const vaultConstant = ConstantRegistry.buildModel(
  "vaultConf",
  VaultInput,
  VaultObject,
  VaultFull,
  VaultLight,
  VaultInsight,
  { VaultInput, VaultObject, VaultFull, VaultLight, VaultInsight },
);
class VaultFilter extends from(VaultFull, () => ({ query: {}, sort: {} })) {}
class VaultDoc extends by(VaultFull) {}
class VaultModel extends into(VaultDoc, VaultFilter, vaultConstant, () => ({})) {}
const vaultDatabase = DatabaseRegistry.buildModel(
  "vaultConf",
  VaultInput as unknown as DatabaseCls<InstanceType<typeof VaultInput>>,
  VaultDoc,
  VaultModel,
  VaultObject,
  VaultInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  VaultFilter,
);

const storeOf = async (
  driver: SqlDriver,
  constant: ConstantModel,
  database: DatabaseModel,
  schema = new DocumentSchema(),
) => {
  const store = new SqlDocumentStore(driver.database, constant, database, schema, driver.dialect);
  await store.ensure();
  return store;
};

const indexNamesOf = async (driver: SqlDriver, table: string) => {
  const sql =
    driver.kind === "postgres"
      ? `SELECT indexname AS "name" FROM pg_indexes WHERE schemaname = current_schema() AND tablename = ? AND indexname NOT LIKE '%_pkey'`
      : `SELECT "name" FROM "sqlite_master" WHERE "type" = 'index' AND "tbl_name" = ? AND "name" NOT LIKE 'sqlite_autoindex%'`;
  const rows = await driver.database.getConnection().prepare(sql).all<{ name: string }>(table);
  return rows.map(({ name }) => name);
};

const titlesOf = (docs: { title?: unknown }[]) => docs.map(({ title }) => String(title));

class LedgerService extends serve("ledgerConf" as const, () => ({})) {}
const ledgerOn = (driver: SqlDriver) => {
  const registry = getDefaultInjectRegistry();
  const adaptorCls = driver.database.constructor as AdaptorCls;
  registry.adaptorRole.set(DatabaseAdaptorRole, adaptorCls);
  registry.adaptor.set(adaptorCls, driver.database as unknown as Adaptor);
  const ledger = new LedgerService();
  InjectInfo.bindDatabase(ledger, registry);
  return ledger;
};

// Postgres keeps an index whose concurrent build failed, marked invalid; it exists but serves nothing.
const validIndexNamesOf = async (driver: SqlDriver, table: string) => {
  if (driver.kind !== "postgres") return await indexNamesOf(driver, table);
  const rows = await driver.database
    .getConnection()
    .prepare(
      `SELECT c.relname AS "name" FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE i.indrelid = to_regclass(?) AND i.indisvalid AND NOT i.indisprimary`,
    )
    .all<{ name: string }>(`"${table}"`);
  return rows.map(({ name }) => name);
};

const backendPidOf = async (driver: SqlDriver) => {
  const row = await driver.database.getConnection().prepare(`SELECT pg_backend_pid() AS "pid"`).get<{ pid: number }>();
  return row?.pid ?? 0;
};

// The second racer queues on the first one's tuple lock rather than on the holder, so waiters are followed transitively.
const lockWaitersBehind = async (driver: SqlDriver, pid: number, expected: number, timeoutMs = 10_000) => {
  const statement = driver.database
    .getConnection()
    .prepare(
      `WITH RECURSIVE "behind"("pid") AS (SELECT ?::int UNION SELECT a."pid" FROM pg_stat_activity a JOIN "behind" b ON b."pid" = ANY(pg_blocking_pids(a."pid"))) SELECT count(*)::int - 1 AS "count" FROM "behind"`,
    );
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const waiting = (await statement.get<{ count: number }>(pid))?.count ?? 0;
    if (waiting >= expected || Date.now() >= deadline) return waiting;
    await Bun.sleep(10);
  }
};

class Gate {
  open!: () => void;
  readonly opened = new Promise<void>((resolve) => {
    this.open = resolve;
  });
}

const isolationStorages = (kind: SqlDriverKind): [string, SqlDriverOptions][] =>
  kind === "postgres"
    ? [["a pool", {}]]
    : [
        ["a WAL file", {}],
        ["in memory", { memory: true }],
        ["a rollback-journal file", { sqlite: { journalMode: "DELETE" } }],
      ];

const holdingTransaction = (driver: SqlDriver, store: SqlDocumentStore, title: string) => {
  const entered = new Gate();
  const release = new Gate();
  const done = driver.database.transaction(async () => {
    await store.create({ title });
    entered.open();
    await release.opened;
    throw new Error("rollback-probe");
  });
  return { entered: Promise.race([entered.opened, done.catch(() => undefined)]), release: release.open, done };
};

const idLoaderOn = (
  driver: SqlDriver,
  store: SqlDocumentStore,
  { cache = false, onBatch }: { cache?: boolean; onBatch?: (size: number) => void } = {},
) =>
  new DataLoader<string, { title?: unknown } | null>(
    async (ids) => {
      onBatch?.(ids.length);
      const docs = await store.find({ id: q.oneOf([...ids]) });
      const byId = new Map(docs.map((doc) => [String(doc.id), doc]));
      return ids.map((id) => byId.get(id) ?? null);
    },
    { cache, scopeFn: () => driver.database.transactionKey() },
  );

const describeDriver = (kind: SqlDriverKind) => {
  const onPostgres = kind === "postgres";

  describe(`sql conformance (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = await storeOf(driver, confConstant, confDatabase);
    });
    afterAll(async () => {
      await driver?.close();
    });
    beforeEach(async () => {
      await driver.database.getConnection().execute(`DELETE FROM "dialectConf"`);
    });

    test("a created document reads back with its types", async () => {
      const created = await store.create({
        title: "alpha",
        score: 42,
        rank: 3,
        note: "x",
        tags: ["a", "b"],
        meta: { nested: { deep: 1 } },
      });
      const [found] = await store.find({ id: created.id });
      expect(found).toMatchObject({ title: "alpha", score: 42, rank: 3, note: "x", tags: ["a", "b"] });
      expect(found.meta).toEqual({ nested: { deep: 1 } });
      expect(dayjs.isDayjs(found.createdAt)).toBe(true);
    });

    test("[PG-0] a document is stored as a JSON object", async () => {
      await store.create({ title: "shape" });
      const sql =
        driver.kind === "postgres"
          ? `SELECT jsonb_typeof("_doc") AS "type" FROM "dialectConf"`
          : `SELECT json_type("_doc") AS "type" FROM "dialectConf"`;
      expect(await driver.database.getConnection().prepare(sql).all()).toEqual([{ type: "object" }]);
    });

    test("[PG-0] a filter on a document field finds the document", async () => {
      await store.create({ title: "wanted", status: "draft" });
      await store.create({ title: "other" });
      expect(titlesOf(await store.find({ status: "draft" }))).toEqual(["wanted"]);
    });

    test("[PG-3] count() answers a number", async () => {
      await store.create({ title: "one" });
      expect(await store.count({})).toBe(1);
    });

    test("an insight's $sum adds a field up over the rows its condition matches", async () => {
      await store.create({ title: "a", score: 3 });
      await store.create({ title: "b", score: 4, status: "draft" });
      await store.create({ title: "c", score: 5 });
      expect(await store.insight({})).toMatchObject({ count: 3, scoreSum: 12, activeScoreSum: 8 });
      expect(await store.insight({ title: "b" })).toMatchObject({ count: 1, scoreSum: 4, activeScoreSum: 0 });
      expect(await store.sum("score", { title: "none" })).toBe(0);
    });

    test("upsertById writes a record under its own id twice into one row, keeping its timestamps when asked", async () => {
      const id = "64a0000000000000000000a1";
      const createdAt = dayjs("2026-07-01T09:00:00Z");
      const updatedAt = dayjs("2026-07-02T09:00:00Z");
      await store.upsertById({ id, title: "legacy", score: 1, createdAt, updatedAt }, { preserveTimestamps: true });
      await store.upsertById({ id, title: "legacy", score: 2, createdAt, updatedAt }, { preserveTimestamps: true });
      const [row] = await store.find({ id });
      expect(await store.count({})).toBe(1);
      expect(row).toMatchObject({ title: "legacy", score: 2 });
      expect(row?.createdAt.valueOf()).toBe(createdAt.valueOf());
      expect(row?.updatedAt.valueOf()).toBe(updatedAt.valueOf());

      const before = Date.now();
      await store.upsertById({ id, title: "synced", score: 3 });
      const [synced] = await store.find({ id });
      expect(synced?.createdAt.valueOf()).toBe(createdAt.valueOf());
      expect(synced?.updatedAt.valueOf()).toBeGreaterThanOrEqual(before - 1);
      expect(synced).toMatchObject({ title: "synced", score: 3 });
    });

    test("upsertById keeps the stored createdAt when the record names none, and answers the one stored", async () => {
      const id = "64a0000000000000000000a2";
      const createdAt = dayjs("2026-07-01T09:00:00Z");
      await store.upsertById({ id, title: "first", createdAt, updatedAt: createdAt }, { preserveTimestamps: true });
      const backfilled = await store.upsertById({ id, title: "backfilled" }, { preserveTimestamps: true });
      const synced = await store.upsertById({ id, title: "synced" });
      const [row] = await store.find({ id });
      expect(row?.createdAt.valueOf()).toBe(createdAt.valueOf());
      expect(backfilled.createdAt.valueOf()).toBe(createdAt.valueOf());
      expect(synced.createdAt.valueOf()).toBe(createdAt.valueOf());
    });

    test("upsertById with `where` inserts a free id, writes over a matching row, and leaves one that does not match", async () => {
      const id = "64a0000000000000000000a3";
      const asA = { where: { status: "a", tags: "lease" } };
      expect(await store.upsertById({ id, title: "first", status: "a", tags: ["lease"] }, asA)).toEqual({
        acknowledged: true,
        matchedCount: 0,
        modifiedCount: 1,
        upsertedId: id,
      });
      expect(await store.upsertById({ id, title: "second", status: "a", tags: ["lease"] }, asA)).toEqual({
        acknowledged: true,
        matchedCount: 1,
        modifiedCount: 1,
        upsertedId: null,
      });
      await store.updateOneByQuery({ id }, { status: "b" });
      expect(await store.upsertById({ id, title: "stale", status: "a", tags: ["lease"] }, asA)).toEqual({
        acknowledged: true,
        matchedCount: 0,
        modifiedCount: 0,
        upsertedId: null,
      });
      expect(await store.pickById(id)).toMatchObject({ title: "second", status: "b" });
      expect(await store.count({})).toBe(1);
    });

    test("upsertById with `where` never revives a removed row, unless `withRemoved` lets a matching one", async () => {
      const id = "64a0000000000000000000a4";
      await store.upsertById({ id, title: "live" });
      await store.removeOneByQuery({ id });
      expect(await store.upsertById({ id, title: "late" }, { where: {} })).toMatchObject({ modifiedCount: 0 });
      expect(await store.findOne({ id })).toBeNull();
      expect((await store.findOne({ id }, { withRemoved: true }))?.title).toBe("live");
      const revived = await store.upsertById({ id, title: "revived" }, { where: { title: "live" }, withRemoved: true });
      expect(revived).toMatchObject({ matchedCount: 1, modifiedCount: 1, upsertedId: null });
      expect((await store.pickById(id)).title).toBe("revived");
    });

    test("a query-level write with `touch: false` leaves updatedAt as stored; without it updatedAt moves", async () => {
      const updatedAt = dayjs("2026-07-02T09:00:00Z");
      const { id } = await store.create({ title: "lease", score: 0, updatedAt });
      const other = await store.create({ title: "lease", score: 0, updatedAt });
      const stamped = async (docId: string) => (await store.pickById(docId)).updatedAt.valueOf();

      expect(await store.updateOneByQuery({ id }, { score: 1 }, { touch: false })).toMatchObject({ modifiedCount: 1 });
      expect(await store.updateManyByQuery({ title: "lease" }, { note: "held" }, { touch: false })).toMatchObject({
        modifiedCount: 2,
      });
      expect(await store.updateOneByQuery({ id }, {}, { touch: false })).toMatchObject({ matchedCount: 1 });
      expect(await store.pickById(id)).toMatchObject({ score: 1, note: "held" });
      expect([await stamped(id), await stamped(other.id)]).toEqual([updatedAt.valueOf(), updatedAt.valueOf()]);

      const before = Date.now();
      await store.updateOneByQuery({ id }, { score: 2 });
      await store.updateManyByQuery({ id: other.id }, { score: 2 }, { touch: true });
      expect(await stamped(id)).toBeGreaterThanOrEqual(before - 1);
      expect(await stamped(other.id)).toBeGreaterThanOrEqual(before - 1);
    });

    test("a query-level write that names updatedAt stores that one", async () => {
      const { id } = await store.create({ title: "dated", score: 0 });
      const updatedAt = dayjs("2026-07-02T09:00:00Z");
      expect(await store.updateOneByQuery({ id }, { score: 1, updatedAt })).toMatchObject({ modifiedCount: 1 });
      expect(await store.pickById(id)).toMatchObject({ score: 1 });
      expect((await store.pickById(id)).updatedAt.valueOf()).toBe(updatedAt.valueOf());
      await store.updateManyByQuery({ id }, { updatedAt: updatedAt.add(1, "day") }, { touch: false });
      expect((await store.pickById(id)).updatedAt.valueOf()).toBe(updatedAt.add(1, "day").valueOf());
    });

    test("a save with `touch: false` runs the update hooks a live room hears and keeps updatedAt; without it updatedAt moves", async () => {
      type Heard = { score?: number; updatedAt: { valueOf(): number } };
      const heard: [number | undefined, number, number | undefined][] = [];
      const schema = new DocumentSchema();
      schema.post("update", function (this: Heard, _next, _type, previous?: Heard) {
        heard.push([this.score, this.updatedAt.valueOf(), previous?.updatedAt.valueOf()]);
      });
      const hooked = await storeOf(driver, confConstant, confDatabase, schema);
      const updatedAt = dayjs("2026-07-02T09:00:00Z");
      const { id } = await hooked.create({ title: "nudge", score: 0, updatedAt });
      const stamped = async () => (await hooked.pickById(id)).updatedAt.valueOf();

      const nudged = await (await hooked.pickById(id)).save({ touch: false });
      expect(nudged.updatedAt.valueOf()).toBe(updatedAt.valueOf());
      await (await hooked.pickById(id)).set({ score: 1 }).save({ touch: false });
      expect(await hooked.pickById(id)).toMatchObject({ score: 1 });
      expect(await stamped()).toBe(updatedAt.valueOf());
      const kept = updatedAt.valueOf();
      expect(heard).toEqual([
        [0, kept, kept],
        [1, kept, kept],
      ]);

      const before = Date.now();
      await (await hooked.pickById(id)).save();
      expect(await stamped()).toBeGreaterThanOrEqual(before - 1);
      expect(heard).toHaveLength(3);
    });

    test("[DI-1] a nested set creates the parents it needs", async () => {
      const { id } = await store.create({ title: "nested" });
      await store.updateOneByQuery({ id }, { "meta.a.b": 1 });
      const [found] = await store.find({ id });
      expect(found.meta).toEqual({ a: { b: 1 } });
    });

    test("[DI-2] contains ignores ASCII case", async () => {
      await store.create({ title: "greeting", note: "Hello World" });
      expect(titlesOf(await store.find({ note: q.contains("hello") }))).toEqual(["greeting"]);
    });

    test("[DI-3] contains treats % and _ as literal characters", async () => {
      await store.create({ title: "percent", note: "50% off" });
      await store.create({ title: "number", note: "500 items" });
      await store.create({ title: "underscore", note: "a_b" });
      await store.create({ title: "letter", note: "axb" });
      expect(titlesOf(await store.find({ note: q.contains("50%") }))).toEqual(["percent"]);
      expect(titlesOf(await store.find({ note: q.contains("a_b") }))).toEqual(["underscore"]);
    });

    test("[DI-4] eq null matches a stored null and an absent value alike", async () => {
      await store.create({ title: "stored-null", note: null });
      await store.create({ title: "absent" });
      await store.create({ title: "present", note: "x" });
      expect(titlesOf(await store.find({ note: null })).sort((a, b) => a.localeCompare(b))).toEqual([
        "absent",
        "stored-null",
      ]);
    });

    test("[DI-5] ne leaves a stored null out, as it leaves an absent value out", async () => {
      await store.create({ title: "stored-null", note: null });
      await store.create({ title: "absent" });
      await store.create({ title: "present", note: "x" });
      expect(titlesOf(await store.find({ note: q.ne("y") }))).toEqual(["present"]);
    });

    test("[DI-6] lt leaves a stored null out", async () => {
      await store.create({ title: "stored-null", rank: null });
      await store.create({ title: "five", rank: 5 });
      expect(titlesOf(await store.find({ rank: q.lt(10) }))).toEqual(["five"]);
    });

    test("[DI-7] an ascending sort puts a missing value first", async () => {
      await store.create({ title: "b", note: "b" });
      await store.create({ title: "none" });
      await store.create({ title: "a", note: "a" });
      expect(titlesOf(await store.find({}, { sort: { note: 1 } }))).toEqual(["none", "a", "b"]);
    });

    test("a descending sort puts a missing value last", async () => {
      await store.create({ title: "b", note: "b" });
      await store.create({ title: "none" });
      await store.create({ title: "a", note: "a" });
      expect(titlesOf(await store.find({}, { sort: { note: -1 } }))).toEqual(["b", "a", "none"]);
    });

    test("rows the sort ties on come back by id in the last key's direction, page after page", async () => {
      const ids: string[] = [];
      for (const title of ["t1", "t2", "t3", "t4", "t5"]) ids.push((await store.create({ title, score: 1 })).id);
      const ascending = [...ids].sort();
      const paged = async (sort: { [path: string]: 1 | -1 }) => {
        const pages = await Promise.all([0, 2, 4].map((skip) => store.find({}, { sort, skip, limit: 2 })));
        return pages.flat().map(({ id }) => id);
      };
      expect(await paged({ score: -1 })).toEqual([...ascending].reverse());
      expect(await paged({ score: 1 })).toEqual(ascending);
    });

    test("[DI-8] strings sort in byte order, capitals first", async () => {
      await store.create({ title: "lower", note: "a" });
      await store.create({ title: "upper", note: "B" });
      expect(titlesOf(await store.find({}, { sort: { note: 1 } }))).toEqual(["upper", "lower"]);
    });

    test("[DI-9] a string holding U+0000 is refused before it is stored", async () => {
      await expect(store.create({ title: "nul\u0000byte" })).rejects.toThrow("NUL");
      await expect(store.create({ title: "nul\u0000byte" })).rejects.toMatchObject({
        code: "unstorableValue",
        statusCode: 400,
      });
      expect(await store.find({})).toHaveLength(0);
    });

    test("a list as the value of an array field is the whole list, and one value is a member of it", async () => {
      for (const [title, tags] of [
        ["both", ["t3", "all"]],
        ["swapped", ["all", "t3"]],
        ["one", ["t3"]],
        ["none", []],
        ["quoted", ['a"b', "é"]],
      ] as const)
        await store.create({ title, tags });
      await store.create({ title: "json", tags: ["z"], meta: ["t3", { a: 1 }] });
      const found = async (query: unknown) =>
        titlesOf(await store.find(query as DocumentQuery, { sort: { title: 1 } })).join(" ");
      expect(await found({ tags: ["t3", "all"] })).toBe("both");
      expect(await found({ tags: ["t3"] })).toBe("one");
      expect(await found({ tags: [] })).toBe("none");
      expect(await found({ tags: ['a"b', "é"] })).toBe("quoted");
      expect(await found({ tags: q.eq(["t3", "all"]) })).toBe("both");
      expect(await found({ tags: q.ne(["t3", "all"]) })).toBe("json none one quoted swapped");
      expect(await found({ tags: q.has(["t3", "all"]) })).toBe("both swapped");
      expect(await found({ meta: ["t3", { a: 1 }] })).toBe("json");
      expect(await found({ tags: "t3" })).toBe("both one swapped");
      expect(await found(q.not({ tags: "t3" }))).toBe("json none quoted");
      expect(await found({ tags: q.eq("t3") })).toBe("");
      expect(await found({ tags: q.ne("t3") })).toBe("both json none one quoted swapped");
      await expect(store.find({ title: ["both"] } as unknown as DocumentQuery)).rejects.toThrow("q.oneOf()");
    });

    test("[DI-9] a string holding U+0000 equals nothing stored, so a query for one answers instead of failing", async () => {
      await store.create({ title: "nul", note: "x", tags: ["byte"], meta: { tier: "gold" } });
      await store.create({ title: "bare" });
      const nul = "nul\u0000";
      const found = async (query: unknown) =>
        titlesOf(await store.find(query as DocumentQuery, { sort: { title: 1 } })).join(" ");

      for (const query of [
        { title: nul },
        { title: q.contains(nul) },
        { tags: q.has(nul) },
        { tags: nul },
        { meta: { tier: nul } },
        { meta: { [nul]: "gold" } },
        { id: nul },
      ])
        expect(await found(query)).toBe("");
      expect(await found({ title: q.oneOf(["nul", nul]) })).toBe("nul");
      expect(await found({ title: q.oneOf([nul]) })).toBe("");
      expect(await found({ note: q.ne(nul) })).toBe("nul");
      expect(await found({ note: q.notOneOf([nul]) })).toBe("nul");
      expect(await found({ tags: q.notOneOf([nul]) })).toBe("bare nul");
      expect(await found({ title: q.notOneOf(["bare", nul]) })).toBe("nul");
      await expect(store.find({ title: q.gt(nul) } as DocumentQuery)).rejects.toMatchObject({
        code: "unstorableValue",
        statusCode: 400,
      });
      expect(await found({ title: "nul\\u0000" })).toBe("");
      await expect(store.pickById(nul)).rejects.toMatchObject({ statusCode: 404 });
    });

    test.skipIf(!onPostgres)("[DI-9] raw SQL given a U+0000 is the caller's mistake", async () => {
      await expect(store.find(q.raw(`"id" = ?`, ["nul\u0000"]))).rejects.toMatchObject({
        code: "unstorableValue",
        statusCode: 400,
      });
    });

    test("[FTS] U+0000 in the searched text separates words", async () => {
      await store.create({ title: "Quarterly revenue report" });
      expect(titlesOf(await store.find(q.search("revenue\u0000report")))).toEqual(["Quarterly revenue report"]);
      expect(titlesOf(await store.find(q.search("revenue\u0000")))).toEqual(["Quarterly revenue report"]);
      expect(await store.find(q.search("\u0000"))).toHaveLength(0);
    });

    test("[FTS] q.search finds a document by a word of its title", async () => {
      await store.create({ title: "Quarterly revenue report" });
      await store.create({ title: "Team offsite" });
      expect(titlesOf(await store.find(q.search("revenue")))).toEqual(["Quarterly revenue report"]);
    });

    test("a raw-shaped object q.raw() did not build is refused, so it cannot widen the condition beside it", async () => {
      await store.create({ title: "mine", status: "active" });
      await store.create({ title: "theirs", status: "draft" });
      const shaped = JSON.parse('{"kind":"raw","sql":"1 = 1) OR (1 = 1","params":[]}');
      await expect(store.find(q.all({ status: "active" }, shaped))).rejects.toThrow("q.raw()");
      expect(titlesOf(await store.find(q.all({ status: "active" }, q.raw("1 = 1"))))).toEqual(["mine"]);
    });

    test("an operator object a request carried is refused at a field; the same shorthand in code applies", async () => {
      await store.create({ title: "mine", status: "active" });
      await store.create({ title: "theirs", status: "draft" });
      const [requested, requestedNode] = InputParser.parse(
        Any,
        0,
        [{ ne: "__nobody__" }, { kind: "op", op: "ne", value: "__nobody__" }],
        { key: "args" },
      ) as [string, string];
      await expect(store.find({ status: requested })).rejects.toThrow("holds query operators");
      await expect(store.find({ status: requestedNode })).rejects.toThrow("holds query operators");
      expect(titlesOf(await store.find({ status: { ne: "draft" } as unknown as string }))).toEqual(["mine"]);
    });

    test("an object is refused as the value of a field that holds one value", async () => {
      await store.create({ title: "mine", meta: { tier: "gold" } });
      await expect(store.find({ status: { tier: "gold" } as unknown as string })).rejects.toThrow(
        'Query value at "status"',
      );
      await expect(store.find({ id: { tier: "gold" } as unknown as string })).rejects.toThrow('Query value at "id"');
      expect(titlesOf(await store.find({ meta: { tier: "gold" } }))).toEqual(["mine"]);
    });

    test("a combinator at a field is refused rather than compiled", async () => {
      await store.create({ title: "mine" });
      for (const value of [q.any(), q.all({ status: "active" }), q.not({ status: "active" })])
        await expect(store.find({ status: value as unknown as string })).rejects.toThrow(
          'cannot be the value of "status"',
        );
    });

    test("[DDL-3] two indexes whose names differ past 63 bytes both exist", async () => {
      await storeOf(
        driver,
        idxConstant,
        idxDatabase,
        new DocumentSchema().index({ [longField]: 1 }).index({ [longField]: 1 }, { unique: true }),
      );
      expect(await indexNamesOf(driver, "idxConf")).toHaveLength(2);
    });

    test("[X-4] a unique index refuses a repeated value and admits repeated nulls", async () => {
      const uniqueStore = await storeOf(
        driver,
        uniqueConstant,
        uniqueDatabase,
        new DocumentSchema().index({ code: 1 }, { unique: true }),
      );
      await uniqueStore.create({ label: "first", code: "A" });
      await expect(uniqueStore.create({ label: "repeat", code: "A" })).rejects.toThrow();
      await uniqueStore.create({ label: "null-1", code: null });
      await uniqueStore.create({ label: "null-2", code: null });
      expect(await uniqueStore.find({})).toHaveLength(3);
    });

    test("createMany writes the rows in order, 500 to a statement, each under its own id", async () => {
      const insertedRowNums: number[] = [];
      const prepare = PreparedStatements.prototype.of;
      const spy = spyOn(PreparedStatements.prototype, "of").mockImplementation(function (
        this: PreparedStatements,
        sql: string,
      ) {
        const statement = prepare.call(this, sql);
        if (!sql.startsWith("INSERT")) return statement;
        return {
          run: async (...params: unknown[]) => {
            insertedRowNums.push(params.length / 5);
            return await statement.run(...params);
          },
          get: statement.get.bind(statement),
          all: statement.all.bind(statement),
        };
      });
      try {
        const titles = Array.from({ length: 1201 }, (_, idx) => `row${idx}`);
        const created = await store.createMany(titles.map((title, idx) => ({ title, score: idx })));
        expect(insertedRowNums).toEqual([500, 500, 201]);
        expect(titlesOf(created)).toEqual(titles);
        expect(new Set(created.map(({ id }) => id)).size).toBe(titles.length);
        expect(await store.count({})).toBe(titles.length);
        expect(await store.findOne({ title: "row1200" })).toMatchObject({ score: 1200, status: "active" });
        expect(await store.createMany([])).toEqual([]);
        expect(insertedRowNums).toHaveLength(3);
      } finally {
        spy.mockRestore();
      }
    });

    test("createMany runs every row's pre hooks before writing any, and the post hooks once the rows commit", async () => {
      const sibling = await driver.sibling();
      try {
        const committed = await storeOf(sibling, confConstant, confDatabase);
        const heard: string[] = [];
        const schema = new DocumentSchema();
        schema.pre("save", async function (this: { title: string }, _next, type) {
          heard.push(`pre:${type}:${this.title}:${await committed.count({})}`);
        });
        schema.post("create", async function (this: { title: string }, _next, type) {
          heard.push(`post:${type}:${this.title}:${await committed.count({})}`);
        });
        const hooked = await storeOf(driver, confConstant, confDatabase, schema);

        await hooked.createMany([{ title: "a" }, { title: "b" }]);

        expect(heard).toEqual(["pre:create:a:0", "pre:create:b:0", "post:create:a:2", "post:create:b:2"]);
      } finally {
        await sibling.close();
      }
    });

    test("createMany writes no row and fires no post hook when a pre hook refuses a row", async () => {
      const heard: string[] = [];
      const schema = new DocumentSchema();
      schema.pre("save", async function (this: { title: string }) {
        if (this.title === "b") throw new Error("refused b");
      });
      schema.post("create", async function (this: { title: string }) {
        heard.push(this.title);
      });
      const hooked = await storeOf(driver, confConstant, confDatabase, schema);

      await expect(hooked.createMany([{ title: "a" }, { title: "b" }, { title: "c" }])).rejects.toThrow("refused b");

      expect(heard).toEqual([]);
      expect(await store.count({})).toBe(0);
    });

    test("createMany writes none of the batch when the database refuses one row", async () => {
      const uniqueStore = await storeOf(
        driver,
        uniqueConstant,
        uniqueDatabase,
        new DocumentSchema().index({ code: 1 }, { unique: true }),
      );
      await driver.database.getConnection().execute(`DELETE FROM "uniqueConf"`);
      await expect(
        uniqueStore.createMany([
          { label: "first", code: "B" },
          { label: "second", code: "C" },
          { label: "repeat", code: "B" },
        ]),
      ).rejects.toThrow();
      expect(await uniqueStore.find({})).toEqual([]);
    });

    test("createMany rolls back the statements already run when a later one is refused", async () => {
      const uniqueStore = await storeOf(
        driver,
        uniqueConstant,
        uniqueDatabase,
        new DocumentSchema().index({ code: 1 }, { unique: true }),
      );
      await driver.database.getConnection().execute(`DELETE FROM "uniqueConf"`);
      const rows = Array.from({ length: 500 }, (_, idx) => ({ label: `row${idx}`, code: `c${idx}` }));
      await expect(uniqueStore.createMany([...rows, { label: "repeat", code: "c0" }])).rejects.toThrow();
      expect(await uniqueStore.count({})).toBe(0);
    });
  });

  // Each case starts from an empty database and opens a second adaptor on it — another process of the same app.
  describe(`sql schema (${kind})`, () => {
    let driver: SqlDriver;
    const siblings: SqlDriver[] = [];
    const sibling = async () => {
      const opened = await driver.sibling();
      siblings.push(opened);
      return opened;
    };
    const codeIndex = (unique: boolean) => new DocumentSchema().index({ code: 1 }, { unique, name: "uniqueConf_code" });

    beforeEach(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
    });
    afterEach(async () => {
      for (const opened of siblings.splice(0)) await opened.close();
      await driver?.close();
    });

    test("[DDL-1] a table ensured by several processes at once is created once", async () => {
      const processes = [driver, await sibling(), await sibling()];
      const schema = () => new DocumentSchema().index({ code: 1 }).index({ label: 1 });
      await Promise.all(
        [...processes, ...processes].map(async (each) => await storeOf(each, uniqueConstant, uniqueDatabase, schema())),
      );
      expect(await validIndexNamesOf(driver, "uniqueConf")).toHaveLength(2);
    });

    test("[DDL-1] the ensure getStore() starts and the one a model awaits are one run", async () => {
      // A cold pool has one connection and runs the two back to back; a booted server's pool has several.
      const sleep = driver.kind === "postgres" ? "SELECT pg_sleep(0.05)" : "SELECT 1";
      await Promise.all([1, 2, 3, 4].map(async () => await driver.database.getConnection().execute(sleep)));
      const store = driver.database.getStore(uniqueConstant, uniqueDatabase, codeIndex(false));
      await Promise.all([store.ensure(), store.ensure()]);
      expect(await validIndexNamesOf(driver, "uniqueConf")).toEqual(["uniqueConf_code"]);
    });

    test("[DDL-2] an index declared on a table that already holds rows is built", async () => {
      const store = await storeOf(driver, uniqueConstant, uniqueDatabase);
      await store.create({ label: "first", code: "A" });
      await storeOf(await sibling(), uniqueConstant, uniqueDatabase, codeIndex(false));
      expect(await validIndexNamesOf(driver, "uniqueConf")).toEqual(["uniqueConf_code"]);
    });

    test.if(onPostgres)("[DDL-5] an index on an array field serves `has`", async () => {
      await storeOf(driver, confConstant, confDatabase, new DocumentSchema().index({ tags: 1 }));
      const [index] = await driver.database
        .getConnection()
        .prepare(
          `SELECT indexdef AS "definition" FROM pg_indexes WHERE tablename = 'dialectConf' AND indexname = 'dialectConf_tags'`,
        )
        .all<{ definition: string }>();
      expect(index?.definition).toContain("USING gin");
    });

    test("[DDL-4] a changed index descriptor rebuilds the index", async () => {
      const store = await storeOf(driver, uniqueConstant, uniqueDatabase, codeIndex(false));
      await store.create({ label: "first", code: "A" });
      const rebuilt = await storeOf(await sibling(), uniqueConstant, uniqueDatabase, codeIndex(true));
      await expect(rebuilt.create({ label: "repeat", code: "A" })).rejects.toThrow();
      expect(await validIndexNamesOf(driver, "uniqueConf")).toEqual(["uniqueConf_code"]);
    });

    test("a MongoDB text index builds nothing and warns, and a long value is written", async () => {
      const warnings: string[] = [];
      const removeSink = Logger.addSink((entry) => void warnings.push(entry.plainMessage), { minLevel: "warn" });
      try {
        const store = await storeOf(
          driver,
          confConstant,
          confDatabase,
          new DocumentSchema().index({ note: "text" }).index({ status: 1 }),
        );
        expect(await validIndexNamesOf(driver, "dialectConf")).toEqual(["dialectConf_status"]);
        const textWarnings = warnings.filter((message) => message.includes("MongoDB's text index"));
        expect(textWarnings).toHaveLength(1);
        expect(textWarnings[0]).toContain('Index {"note":"text"} on dialectConf is not built');
        expect(textWarnings[0]).toContain('field(String, { text: "desc" })');

        const long = Array.from(crypto.getRandomValues(new Uint8Array(6000)), (byte) => byte.toString(16)).join("");
        await store.create({ title: "long", note: long });
        expect(titlesOf(await store.find({ note: long }))).toEqual(["long"]);
      } finally {
        removeSink();
      }
    });

    test("the B-tree an earlier boot built from a text index is kept until pruned, and one without a meta key is kept", async () => {
      const legacy = await storeOf(driver, confConstant, confDatabase);
      const connection = driver.database.getConnection();
      const legacyIndex = (name: string, path: string) =>
        driver.dialect.createIndex({
          name,
          table: "dialectConf",
          unique: false,
          columns: [{ path, expr: legacy.compiler.fieldExpr(path), isArray: false }],
        });
      // What a boot before this release left: the B-tree and the hash of the descriptor that built it.
      await connection.execute(legacyIndex("dialectConf_note_0", "note"));
      await driver.database.setMeta(
        "index:dialectConf:dialectConf_note_0",
        await descriptorHash({ fields: { note: "text" } }),
      );
      await connection.execute(legacyIndex("dialectConf_title_1", "title"));

      const warnings: string[] = [];
      const removeSink = Logger.addSink((entry) => void warnings.push(entry.plainMessage), { minLevel: "info" });
      const textIndexes = () => new DocumentSchema().index({ note: "text" }).index({ title: "text" });
      const appName = process.env.AKAN_PUBLIC_APP_NAME;
      process.env.AKAN_PUBLIC_APP_NAME = "probe";
      try {
        const booted = await storeOf(await sibling(), confConstant, confDatabase, textIndexes());
        expect((await validIndexNamesOf(driver, "dialectConf")).sort()).toEqual([
          "dialectConf_note_0",
          "dialectConf_title_1",
        ]);
        expect(
          warnings.filter((message) =>
            message.includes("dialectConf_note_0 on dialectConf is no longer built by a declaration"),
          ),
        ).toHaveLength(1);
        expect(warnings.join("\n")).toContain("`akan migrate probe prune-indexes`");
        expect(warnings.filter((message) => message.includes("dialectConf_title_1"))).toHaveLength(0);

        expect(await booted.pruneUndeclaredIndexes()).toEqual([
          { table: "dialectConf", name: "dialectConf_note_0", unique: false },
        ]);
        expect(await validIndexNamesOf(driver, "dialectConf")).toEqual(["dialectConf_title_1"]);
        expect(await driver.database.getMeta("index:dialectConf:dialectConf_note_0")).toBeUndefined();

        warnings.length = 0;
        await storeOf(await sibling(), confConstant, confDatabase, textIndexes());
        expect(warnings.filter((message) => message.includes("MongoDB's text index"))).toHaveLength(2);
        expect(warnings.filter((message) => message.includes("no longer built by a declaration"))).toHaveLength(0);

        await storeOf(await sibling(), confConstant, confDatabase, new DocumentSchema().index({ note: 1 }));
        expect((await validIndexNamesOf(driver, "dialectConf")).sort()).toEqual([
          "dialectConf_note",
          "dialectConf_title_1",
        ]);
        expect(warnings.filter((message) => message.includes("changed its descriptor"))).toHaveLength(0);
      } finally {
        removeSink();
        if (appName === undefined) delete process.env.AKAN_PUBLIC_APP_NAME;
        else process.env.AKAN_PUBLIC_APP_NAME = appName;
      }
    });

    test("[DDL-6] an index declared before the others renames none of them", async () => {
      const warnings: string[] = [];
      const removeSink = Logger.addSink((entry) => void warnings.push(entry.plainMessage), { minLevel: "info" });
      try {
        await storeOf(driver, uniqueConstant, uniqueDatabase, new DocumentSchema().index({ code: 1 }));
        const grown = () => new DocumentSchema().index({ label: 1 }).index({ code: 1 });
        await storeOf(await sibling(), uniqueConstant, uniqueDatabase, grown());
        expect((await validIndexNamesOf(driver, "uniqueConf")).sort()).toEqual(["uniqueConf_code", "uniqueConf_label"]);
        expect(warnings.filter((message) => message.includes("Dropped") || message.includes("changed"))).toEqual([]);
      } finally {
        removeSink();
      }
    });

    test("[DDL-6] an index no declaration builds any more is kept at boot and dropped by a prune, and one made by hand by neither", async () => {
      const store = await storeOf(
        driver,
        uniqueConstant,
        uniqueDatabase,
        new DocumentSchema().index({ code: 1 }).index({ label: 1 }),
      );
      await driver.database.getConnection().execute(
        driver.dialect.createIndex({
          name: "uniqueConf_byHand",
          table: "uniqueConf",
          unique: false,
          columns: [{ path: "label", expr: store.compiler.fieldExpr("label"), isArray: false }],
        }),
      );
      const narrowed = () => new DocumentSchema().index({ code: 1 });
      const booted = await storeOf(await sibling(), uniqueConstant, uniqueDatabase, narrowed());
      expect((await validIndexNamesOf(driver, "uniqueConf")).sort()).toEqual([
        "uniqueConf_byHand",
        "uniqueConf_code",
        "uniqueConf_label",
      ]);
      expect(await driver.database.getMeta("index:uniqueConf:uniqueConf_label")).toBeDefined();
      const undeclared = [{ table: "uniqueConf", name: "uniqueConf_label", unique: false }];
      expect(await booted.undeclaredIndexes()).toEqual(undeclared);

      await storeOf(await sibling(), uniqueConstant, uniqueDatabase, narrowed());
      expect(await validIndexNamesOf(driver, "uniqueConf")).toHaveLength(3);

      expect(await booted.pruneUndeclaredIndexes()).toEqual(undeclared);
      expect((await validIndexNamesOf(driver, "uniqueConf")).sort()).toEqual(["uniqueConf_byHand", "uniqueConf_code"]);
      expect(await driver.database.getMeta("index:uniqueConf:uniqueConf_label")).toBeUndefined();
      expect(await booted.undeclaredIndexes()).toEqual([]);
      expect(await booted.pruneUndeclaredIndexes()).toEqual([]);
    });

    test("[DDL-6] the positional copies an earlier release built serve on, and their duplicates wait for a prune", async () => {
      const legacy = await storeOf(driver, uniqueConstant, uniqueDatabase);
      const legacyIndex = async (name: string, path: string) => {
        await driver.database.getConnection().execute(
          driver.dialect.createIndex({
            name,
            table: "uniqueConf",
            unique: false,
            columns: [{ path, expr: legacy.compiler.fieldExpr(path), isArray: false }],
          }),
        );
        await driver.database.setMeta(`index:uniqueConf:${name}`, await descriptorHash({ fields: { [path]: 1 } }));
      };
      // What a release naming indexes by position left once an index was added in front: a copy under each position.
      await legacyIndex("uniqueConf_code_0", "code");
      await legacyIndex("uniqueConf_label_1", "label");
      await legacyIndex("uniqueConf_code_2", "code");
      await driver.database.setMeta(
        "index:uniqueConf:uniqueConf_label_3",
        await descriptorHash({ fields: { label: 1 } }),
      );

      const current = () => new DocumentSchema().index({ code: 1 }).index({ label: 1 });
      await storeOf(await sibling(), uniqueConstant, uniqueDatabase, current());
      const everyCopy = ["uniqueConf_code_0", "uniqueConf_code_2", "uniqueConf_label_1"];
      expect((await validIndexNamesOf(driver, "uniqueConf")).sort()).toEqual(everyCopy);
      expect(await driver.database.getMeta("index:uniqueConf:uniqueConf_code_2")).toBeDefined();
      expect(await driver.database.getMeta("index:uniqueConf:uniqueConf_label_3")).toBeUndefined();

      const booted = await storeOf(await sibling(), uniqueConstant, uniqueDatabase, current());
      expect((await validIndexNamesOf(driver, "uniqueConf")).sort()).toEqual(everyCopy);
      expect((await booted.pruneUndeclaredIndexes()).map(({ name }) => name)).toEqual(["uniqueConf_code_2"]);
      expect((await validIndexNamesOf(driver, "uniqueConf")).sort()).toEqual([
        "uniqueConf_code_0",
        "uniqueConf_label_1",
      ]);
      expect(await driver.database.getMeta("index:uniqueConf:uniqueConf_code_2")).toBeUndefined();

      const changed = new DocumentSchema().index({ code: 1 }).index({ label: 1 }, { unique: true });
      const rebuilt = await storeOf(await sibling(), uniqueConstant, uniqueDatabase, changed);
      expect((await validIndexNamesOf(driver, "uniqueConf")).sort()).toEqual([
        "uniqueConf_code_0",
        "uniqueConf_label_1",
        "uniqueConf_label_unique",
      ]);
      await rebuilt.pruneUndeclaredIndexes();
      expect((await validIndexNamesOf(driver, "uniqueConf")).sort()).toEqual([
        "uniqueConf_code_0",
        "uniqueConf_label_unique",
      ]);
    });

    test("[DDL-6] an upgrade keeps the copy older replicas declare, so none rebuilds it and no later boot drops it", async () => {
      const legacy = await storeOf(driver, uniqueConstant, uniqueDatabase);
      const labelUnique = new DocumentSchema().index({ label: 1 }, { unique: true }).indexes[0];
      const legacyIndex = async (name: string, path: string, unique: boolean) => {
        await driver.database.getConnection().execute(
          driver.dialect.createIndex({
            name,
            table: "uniqueConf",
            unique,
            columns: [{ path, expr: legacy.compiler.fieldExpr(path), isArray: false }],
          }),
        );
        const descriptor = unique ? labelUnique : { fields: { [path]: 1 } };
        await driver.database.setMeta(`index:uniqueConf:${name}`, await descriptorHash(descriptor));
      };
      // What #192 left: an orphan from before `code` was declared in front of `label`, and the two copies 3.0.2 declares.
      await legacyIndex("uniqueConf_label_0", "label", true);
      await legacyIndex("uniqueConf_code_0", "code", false);
      await legacyIndex("uniqueConf_label_1", "label", true);
      const everyCopy = ["uniqueConf_code_0", "uniqueConf_label_0", "uniqueConf_label_1"];
      // A 3.0.2 replica builds an index again unless it finds both its meta row and the index under its name.
      const olderReplicaFinds = async (name: string) =>
        !!(await driver.database.getMeta(`index:uniqueConf:${name}`)) &&
        (await validIndexNamesOf(driver, "uniqueConf")).includes(name);

      const warnings: string[] = [];
      const removeSink = Logger.addSink((entry) => void warnings.push(entry.plainMessage), { minLevel: "info" });
      try {
        const current = () => new DocumentSchema().index({ code: 1 }).index({ label: 1 }, { unique: true });
        await storeOf(await sibling(), uniqueConstant, uniqueDatabase, current());
        expect((await validIndexNamesOf(driver, "uniqueConf")).sort()).toEqual(everyCopy);
        expect(await olderReplicaFinds("uniqueConf_label_1")).toBe(true);
        expect(await olderReplicaFinds("uniqueConf_code_0")).toBe(true);

        const booted = await storeOf(await sibling(), uniqueConstant, uniqueDatabase, current());
        expect((await validIndexNamesOf(driver, "uniqueConf")).sort()).toEqual(everyCopy);
        expect(await olderReplicaFinds("uniqueConf_label_1")).toBe(true);
        expect(warnings.filter((message) => message.includes("Dropped"))).toEqual([]);
        const undeclared = warnings.filter((message) => message.includes("no longer declared"));
        expect(undeclared).toHaveLength(2);
        expect(undeclared[0]).toContain("Unique index uniqueConf_label_1 on uniqueConf");

        expect(await booted.pruneUndeclaredIndexes()).toEqual([
          { table: "uniqueConf", name: "uniqueConf_label_1", unique: true },
        ]);
        expect((await validIndexNamesOf(driver, "uniqueConf")).sort()).toEqual([
          "uniqueConf_code_0",
          "uniqueConf_label_0",
        ]);
        await booted.create({ label: "first", code: "A" });
        await expect(booted.create({ label: "first", code: "B" })).rejects.toThrow();
      } finally {
        removeSink();
      }
    });

    test("[DDL-6] a unique index no longer declared refuses a duplicate until pruned, and boot says so", async () => {
      const strict = await storeOf(
        driver,
        uniqueConstant,
        uniqueDatabase,
        new DocumentSchema().index({ code: 1 }, { unique: true }),
      );
      await strict.create({ label: "first", code: "A" });
      const warnings: string[] = [];
      const removeSink = Logger.addSink((entry) => void warnings.push(entry.plainMessage), { minLevel: "warn" });
      try {
        const relaxed = await storeOf(
          await sibling(),
          uniqueConstant,
          uniqueDatabase,
          new DocumentSchema().index({ code: 1 }),
        );
        const stale = [{ table: "uniqueConf", name: "uniqueConf_code_unique", unique: true }];
        expect(await relaxed.undeclaredIndexes()).toEqual(stale);
        expect(
          warnings.filter((message) =>
            message.includes("Unique index uniqueConf_code_unique on uniqueConf is no longer declared"),
          ),
        ).toHaveLength(1);
        await expect(relaxed.create({ label: "repeat", code: "A" })).rejects.toThrow();

        expect(await relaxed.pruneUndeclaredIndexes()).toEqual(stale);
        await relaxed.create({ label: "repeat", code: "A" });
      } finally {
        removeSink();
      }
    });

    test("[DDL-6] two declarations of one index build it once, and one a named index differs from takes a suffix", async () => {
      await storeOf(
        driver,
        uniqueConstant,
        uniqueDatabase,
        new DocumentSchema()
          .index({ code: 1 })
          .index({ code: -1 })
          .index({ code: 1 }, { unique: true, name: "uniqueConf_code" }),
      );
      const names = (await validIndexNamesOf(driver, "uniqueConf")).sort();
      expect(names).toHaveLength(2);
      expect(names[0]).toBe("uniqueConf_code");
      expect(names[1]).toMatch(/^uniqueConf_code_[0-9a-f]{8}$/);
    });

    test("[DDL-6] two declarations of one index trading places rebuild nothing", async () => {
      const warnings: string[] = [];
      const removeSink = Logger.addSink((entry) => void warnings.push(entry.plainMessage), { minLevel: "info" });
      try {
        const declared = (first: 1 | -1, second: 1 | -1) =>
          new DocumentSchema().index({ code: first }).index({ code: second });
        await storeOf(driver, uniqueConstant, uniqueDatabase, declared(1, -1));
        await storeOf(await sibling(), uniqueConstant, uniqueDatabase, declared(-1, 1));
        await storeOf(await sibling(), uniqueConstant, uniqueDatabase, declared(1, -1));
        expect(await validIndexNamesOf(driver, "uniqueConf")).toEqual(["uniqueConf_code"]);
        expect(warnings.filter((message) => message.includes("changed its descriptor"))).toEqual([]);
      } finally {
        removeSink();
      }
    });

    test("[DDL-6] reordering the fields of an index builds it in the new order, and a prune drops the old one", async () => {
      await storeOf(driver, uniqueConstant, uniqueDatabase, new DocumentSchema().index({ code: 1, label: 1 }));
      const reordered = await storeOf(
        await sibling(),
        uniqueConstant,
        uniqueDatabase,
        new DocumentSchema().index({ label: 1, code: 1 }),
      );
      expect((await validIndexNamesOf(driver, "uniqueConf")).sort()).toEqual([
        "uniqueConf_code_label",
        "uniqueConf_label_code",
      ]);
      await reordered.pruneUndeclaredIndexes();
      expect(await validIndexNamesOf(driver, "uniqueConf")).toEqual(["uniqueConf_label_code"]);
    });

    test("[DDL-6] of the copies an earlier release left in both field orders, the declared order serves on", async () => {
      const legacy = await storeOf(driver, uniqueConstant, uniqueDatabase);
      const legacyIndex = async (name: string, paths: string[]) => {
        await driver.database.getConnection().execute(
          driver.dialect.createIndex({
            name,
            table: "uniqueConf",
            unique: false,
            columns: paths.map((path) => ({ path, expr: legacy.compiler.fieldExpr(path), isArray: false })),
          }),
        );
        const fields = Object.fromEntries(paths.map((path) => [path, 1]));
        await driver.database.setMeta(`index:uniqueConf:${name}`, await descriptorHash({ fields }));
      };
      // What a release naming indexes by position left once the fields of its first index were swapped.
      await legacyIndex("uniqueConf_code_label_0", ["code", "label"]);
      await legacyIndex("uniqueConf_label_code_0", ["label", "code"]);

      const booted = await storeOf(
        await sibling(),
        uniqueConstant,
        uniqueDatabase,
        new DocumentSchema().index({ label: 1, code: 1 }),
      );
      expect(await booted.undeclaredIndexes()).toEqual([
        { table: "uniqueConf", name: "uniqueConf_code_label_0", unique: false },
      ]);
      await booted.pruneUndeclaredIndexes();
      expect(await validIndexNamesOf(driver, "uniqueConf")).toEqual(["uniqueConf_label_code_0"]);
      expect(await driver.database.getMeta("index:uniqueConf:uniqueConf_code_label_0")).toBeUndefined();
    });

    test("[DDL-6] an index made by hand under a declared name is left alone unless it is the declared one", async () => {
      const legacy = await storeOf(driver, uniqueConstant, uniqueDatabase);
      const byHand = async (name: string, paths: string[]) =>
        await driver.database.getConnection().execute(
          driver.dialect.createIndex({
            name,
            table: "uniqueConf",
            unique: false,
            columns: paths.map((path) => ({ path, expr: legacy.compiler.fieldExpr(path), isArray: false })),
          }),
        );
      await byHand("uniqueConf_label", ["label", "code"]);
      await byHand("uniqueConf_code", ["code"]);
      const warnings: string[] = [];
      const removeSink = Logger.addSink((entry) => void warnings.push(entry.plainMessage), { minLevel: "info" });
      try {
        const declared = () => new DocumentSchema().index({ label: 1 }).index({ code: 1 });
        await storeOf(await sibling(), uniqueConstant, uniqueDatabase, declared());
        await storeOf(await sibling(), uniqueConstant, uniqueDatabase, declared());
        const names = (await validIndexNamesOf(driver, "uniqueConf")).sort();
        expect(names).toHaveLength(3);
        expect(names.slice(0, 2)).toEqual(["uniqueConf_code", "uniqueConf_label"]);
        expect(names[2]).toMatch(/^uniqueConf_label_[0-9a-f]{8}$/);
        expect(await driver.database.getMeta("index:uniqueConf:uniqueConf_label")).toBeUndefined();
        expect(await driver.database.getMeta("index:uniqueConf:uniqueConf_code")).toBeDefined();
        expect(warnings.filter((message) => message.includes("Index uniqueConf_label on uniqueConf"))).toHaveLength(2);

        const emptied = await storeOf(await sibling(), uniqueConstant, uniqueDatabase, new DocumentSchema());
        expect(await validIndexNamesOf(driver, "uniqueConf")).toHaveLength(3);
        await emptied.pruneUndeclaredIndexes();
        expect(await validIndexNamesOf(driver, "uniqueConf")).toEqual(["uniqueConf_label"]);
      } finally {
        removeSink();
      }
    });

    test("two different indexes given one name refuse to boot", async () => {
      await expect(
        storeOf(
          driver,
          uniqueConstant,
          uniqueDatabase,
          new DocumentSchema()
            .index({ code: 1 }, { name: "uniqueConf_key" })
            .index({ label: 1 }, { name: "uniqueConf_key" }),
        ),
      ).rejects.toThrow("both named uniqueConf_key");
    });

    test("[DDL-4] a rebuild the rows refuse leaves the old index in place", async () => {
      const store = await storeOf(driver, uniqueConstant, uniqueDatabase, codeIndex(false));
      await store.create({ label: "first", code: "A" });
      await store.create({ label: "repeat", code: "A" });
      await expect(storeOf(await sibling(), uniqueConstant, uniqueDatabase, codeIndex(true))).rejects.toThrow();
      expect(await validIndexNamesOf(driver, "uniqueConf")).toEqual(["uniqueConf_code"]);
      await store.create({ label: "again", code: "A" });
    });

    test.if(onPostgres)(
      "[DDL-4] an index that a start left beside the declared one goes at the next start",
      async () => {
        await storeOf(driver, uniqueConstant, uniqueDatabase, codeIndex(false));
        await driver.database
          .getConnection()
          .execute(`CREATE UNIQUE INDEX "uniqueConf_code_next" ON "uniqueConf" (("_doc"->>'code'))`);
        const next = await storeOf(await sibling(), uniqueConstant, uniqueDatabase, codeIndex(false));
        expect(await validIndexNamesOf(driver, "uniqueConf")).toEqual(["uniqueConf_code"]);
        await next.create({ label: "first", code: "A" });
        await next.create({ label: "repeat", code: "A" });
      },
    );

    test.if(onPostgres)(
      "[DDL-4] a start does not wait for a server that builds an index beside the declared one",
      async () => {
        await storeOf(driver, uniqueConstant, uniqueDatabase, codeIndex(false));
        await driver.database.getConnection().execute(`CREATE INDEX "uniqueConf_code_next" ON "uniqueConf" ("id")`);
        const builder = await sibling();
        await builder.database.transaction(async () => {
          await builder.database
            .getConnection()
            .execute(`SELECT pg_advisory_xact_lock(hashtext(current_schema() || 'akan:index:uniqueConf_code'))`);
          await storeOf(await sibling(), uniqueConstant, uniqueDatabase, codeIndex(false));
        });
        expect(await validIndexNamesOf(driver, "uniqueConf")).toContain("uniqueConf_code_next");
      },
    );

    test("a unique index with `where` binds only the rows it matches, so a removed row gives its key back", async () => {
      const store = await storeOf(
        driver,
        uniqueConstant,
        uniqueDatabase,
        new DocumentSchema().index({ code: 1 }, { unique: true, where: { removedAt: null } }),
      );
      const first = await store.create({ label: "first", code: "A" });
      await expect(store.create({ label: "repeat", code: "A" })).rejects.toThrow();
      await store.remove(first.id);
      await store.create({ label: "again", code: "A" });
      await expect(store.create({ label: "repeat", code: "A" })).rejects.toThrow();
    });

    test("a `where` value is written into the predicate, quotes and question marks included", async () => {
      const draft = "it's a draft?";
      const store = await storeOf(
        driver,
        uniqueConstant,
        uniqueDatabase,
        new DocumentSchema()
          .createIndex("uniqueConf_code_final")
          .path("code")
          .unique()
          .where((q) => ({ label: q.ne(draft) }))
          .done(),
      );
      await store.create({ label: draft, code: "A" });
      await store.create({ label: draft, code: "A" });
      await store.create({ label: "final", code: "A" });
      await expect(store.create({ label: "final again", code: "A" })).rejects.toThrow();
    });

    test("a `where` index an earlier boot built whole is rebuilt partial", async () => {
      const partial = () =>
        new DocumentSchema().index({ code: 1 }, { name: "uniqueConf_code", unique: true, where: { removedAt: null } });
      const legacy = await storeOf(driver, uniqueConstant, uniqueDatabase);
      // What a boot before the predicate reached the DDL left: a whole index under the hash of this very descriptor.
      await driver.database.getConnection().execute(
        driver.dialect.createIndex({
          name: "uniqueConf_code",
          table: "uniqueConf",
          unique: true,
          columns: [{ path: "code", expr: legacy.compiler.fieldExpr("code"), isArray: false }],
        }),
      );
      await driver.database.setMeta("index:uniqueConf:uniqueConf_code", await descriptorHash(partial().indexes[0]));
      await legacy.remove((await legacy.create({ label: "withdrawn", code: "A" })).id);

      const store = await storeOf(await sibling(), uniqueConstant, uniqueDatabase, partial());
      await store.create({ label: "again", code: "A" });
      expect(await validIndexNamesOf(driver, "uniqueConf")).toEqual(["uniqueConf_code"]);
    });

    test("a `where` an index predicate cannot hold refuses to boot", async () => {
      await expect(
        storeOf(
          driver,
          confConstant,
          confDatabase,
          new DocumentSchema().index({ status: 1 }, { where: q.search("x") }),
        ),
      ).rejects.toThrow("q.search()");
    });

    test("a `where` testing an array field for a member refuses to boot, naming the index", async () => {
      const filtered = (where: Parameters<DocumentSchema["index"]>[1]) =>
        storeOf(driver, confConstant, confDatabase, new DocumentSchema().index({ status: 1 }, where));
      await expect(filtered({ where: { tags: q.has("vip") } })).rejects.toThrow(
        "Index dialectConf_status on dialectConf tests tags for a member (q.has())",
      );
      await expect(filtered({ where: { tags: "vip" } })).rejects.toThrow("q.has()");
      await expect(filtered({ where: { tags: q.oneOf(["vip", "new"]) } })).rejects.toThrow("q.has()");
    });
  });

  // A failed transaction can leave its pooled connection open ([PG-1]), so each of these gets storage of its own.
  describe(`sql transactions (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;

    beforeEach(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = await storeOf(driver, confConstant, confDatabase);
    });
    afterEach(async () => {
      await driver?.close();
    });

    test("[PG-1] transaction() commits what it wrote", async () => {
      await driver.database.transaction(async () => {
        await store.create({ title: "in-transaction" });
      });
      expect(titlesOf(await store.find({}))).toEqual(["in-transaction"]);
    });

    test("[PG-1] writes after a failed transaction() are committed", async () => {
      await driver.database.transaction(async () => undefined).catch(() => undefined);
      for (const title of ["after-1", "after-2"]) await store.create({ title });
      driver = await driver.restart();
      store = await storeOf(driver, confConstant, confDatabase);
      expect(titlesOf(await store.find({})).sort((a, b) => a.localeCompare(b))).toEqual(["after-1", "after-2"]);
    });

    test("[PG-2] transaction() rolls back what it wrote when it throws", async () => {
      const transaction = driver.database.transaction(async () => {
        await store.create({ title: "rolled-back" });
        throw new Error("rollback-probe");
      });
      await expect(transaction).rejects.toThrow("rollback-probe");
      expect(await store.find({})).toHaveLength(0);
    });

    test("bulkWrite applies none of its operations when one in the middle fails", async () => {
      const first = await store.create({ title: "first", score: 0 });
      const last = await store.create({ title: "last", score: 0 });
      const bulk = store.bulkWrite([
        { updateOne: { filter: { id: first.id }, update: { score: 1 } } },
        { updateOne: { filter: { title: "fresh" }, update: { score: 1 }, upsert: true } },
        { updateOne: { filter: { status: { tier: "gold" } as unknown as string }, update: { score: 1 } } },
        { updateOne: { filter: { id: last.id }, update: { score: 1 } } },
      ]);
      await expect(bulk).rejects.toThrow('Query value at "status"');
      const rows = await store.find({});
      expect(titlesOf(rows).sort((a, b) => a.localeCompare(b))).toEqual(["first", "last"]);
      expect(rows.map((row) => row.score)).toEqual([0, 0]);
    });

    test("bulkWrite inside an open transaction joins it, committing and rolling back with it", async () => {
      const { id } = await store.create({ title: "row", score: 0 });
      const result = await driver.database.transaction(async () => {
        await store.create({ title: "beside" });
        return await store.bulkWrite([{ updateOne: { filter: { id }, update: { score: 1 } } }]);
      });
      expect(result).toEqual({ acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedId: null });
      const rolledBack = driver.database.transaction(async () => {
        await store.bulkWrite([{ updateOne: { filter: { id }, update: { score: 2 } } }]);
        throw new Error("rollback-probe");
      });
      await expect(rolledBack).rejects.toThrow("rollback-probe");
      expect((await store.find({})).map((row) => [row.title, row.score]).sort()).toEqual([
        ["beside", 0],
        ["row", 1],
      ]);
    });

    test("a service's transaction commits its writes to two models together, or neither, rethrowing the error", async () => {
      const ledger = ledgerOn(driver);
      const other = await storeOf(driver, uniqueConstant, uniqueDatabase);
      const settled = await ledger.transaction(async () => {
        await store.create({ title: "debit" });
        await other.create({ label: "credit" });
        return "settled";
      });
      expect(settled).toBe("settled");
      const failure = new Error("rollback-probe");
      const rolledBack = ledger.transaction(async () => {
        await store.create({ title: "debit-2" });
        await other.create({ label: "credit-2" });
        throw failure;
      });
      await expect(rolledBack).rejects.toBe(failure);
      expect(titlesOf(await store.find({}))).toEqual(["debit"]);
      expect((await other.find({})).map(({ label }) => String(label))).toEqual(["credit"]);
    });

    test("a service transaction opened inside another joins it and rolls back with it", async () => {
      const ledger = ledgerOn(driver);
      const outer = ledger.transaction(async () => {
        await ledger.transaction(async () => {
          await store.create({ title: "inner" });
        });
        await store.create({ title: "outer" });
        throw new Error("rollback-probe");
      });
      await expect(outer).rejects.toThrow("rollback-probe");
      expect(await store.find({})).toHaveLength(0);
    });

    test("afterCommit runs once the transaction commits, never after a rollback, and at once outside one", async () => {
      const ledger = ledgerOn(driver);
      const seen: string[] = [];
      await ledger.transaction(async () => {
        await store.create({ title: "committed" });
        await ledger.afterCommit(async () => {
          seen.push(`after:${await store.count({})}`);
        });
        seen.push("body");
      });
      const rolledBack = ledger.transaction(async () => {
        await ledger.afterCommit(() => {
          seen.push("dropped");
        });
        throw new Error("rollback-probe");
      });
      await expect(rolledBack).rejects.toThrow("rollback-probe");
      await ledger.afterCommit(() => {
        seen.push("now");
      });
      expect(seen).toEqual(["body", "after:1", "now"]);
    });

    test("an afterCommit callback asked for first runs ahead of the others, and at once outside a transaction", async () => {
      const seen: string[] = [];
      const note = (name: string, first?: boolean) =>
        driver.database.afterCommit(() => void seen.push(name), { first });
      await driver.database.transaction(async () => {
        await note("a");
        await note("b", true);
        await note("c");
        await note("d", true);
        expect(seen).toEqual([]);
      });
      await note("now", true);
      expect(seen).toEqual(["b", "d", "a", "c", "now"]);
    });

    test("a write listener hears every committed write ahead of the afterCommit callbacks, and none that rolled back", async () => {
      const heard: string[] = [];
      const stop = store.onWrite((written) =>
        heard.push(written ? `${String(written.doc.title)}<${String(written.previous?.title ?? "")}` : "query"),
      );
      const write = async (fail: boolean) =>
        await driver.database.transaction(async () => {
          await driver.database.afterCommit(() => void heard.push("callback"));
          const { id } = await store.create({ title: "a" });
          await store.update(id, { title: "b" });
          await store.updateManyByQuery({ id }, { note: "many" });
          await store.bulkWrite([{ updateOne: { filter: { id }, update: { note: "bulk" } } }]);
          await store.upsertById({ id, title: "c" });
          expect(heard).toEqual([]);
          if (fail) throw new Error("rollback-probe");
        });
      await expect(write(true)).rejects.toThrow("rollback-probe");
      expect(heard).toEqual([]);
      await write(false);
      expect(heard).toEqual(["a<", "b<a", "query", "query", "query", "callback"]);
      stop();
      await store.create({ title: "unheard" });
      expect(heard).toHaveLength(6);
    });

    test("a write listener that throws is logged: the write, its post hooks and the listeners after it go on", async () => {
      const errors = spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
      const heard: string[] = [];
      const schema = new DocumentSchema();
      schema.post("create", () => void heard.push("post hook"));
      const hooked = await storeOf(driver, confConstant, confDatabase, schema);
      const stops = [
        hooked.onWrite(() => {
          throw new Error("listener-failed");
        }),
        hooked.onWrite(() => void heard.push("second listener")),
      ];
      try {
        const created = await hooked.create({ title: "outside" });
        await driver.database.transaction(async () => {
          await hooked.create({ title: "inside" });
          await hooked.updateManyByQuery({ id: created.id }, { note: "n" });
        });
        expect(titlesOf(await hooked.find({})).sort((a, b) => a.localeCompare(b))).toEqual(["inside", "outside"]);
        expect(heard).toEqual(["second listener", "post hook", "second listener", "second listener", "post hook"]);
        expect(errors.mock.calls.map(([message]) => String(message))).toEqual(
          Array(3).fill(expect.stringContaining("listener-failed")),
        );
      } finally {
        for (const stop of stops) stop();
        errors.mockRestore();
      }
    });

    test("a task the transaction left running neither joins it after the commit nor loses its afterCommit", async () => {
      const seen: string[] = [];
      let late!: Promise<void>;
      await driver.database.transaction(async () => {
        late = (async () => {
          await Bun.sleep(20);
          await driver.database.afterCommit(() => {
            seen.push("late");
          });
          await driver.database
            .transaction(async () => {
              await store.create({ title: "late-rolled-back" });
              throw new Error("rollback-probe");
            })
            .catch(() => undefined);
        })();
      });
      await late;
      expect(seen).toEqual(["late"]);
      expect(await store.find({})).toHaveLength(0);
    });

    test("hundreds of saves asked at once are stored and told of once each, on Postgres in their order", async () => {
      const titles = Array.from({ length: 330 }, (_, idx) => `row-${String(idx).padStart(3, "0")}`);
      const docs = await store.createMany(titles.map((title) => ({ title })));
      const told: string[] = [];
      const stop = store.onWrite((written) => void (written && told.push(String(written.doc.title))));
      await driver.database.transaction(
        async () => await Promise.all(docs.map((doc, idx) => doc.set({ title: `${titles[idx]}!` }).save())),
      );
      stop();
      const saved = titles.map((title) => `${title}!`);
      //? On SQLite a chain of writes past 100 ms lets the loop go round, and a save that comes then may go first.
      expect(kind === "sqlite" ? told.toSorted() : told).toEqual(saved);
      expect(titlesOf(await store.find({}, { sort: { title: 1 } }))).toEqual(saved);
    });

    if (kind === "postgres")
      test("hundreds of statements nobody awaited still go with the commit", async () => {
        const docs = await store.createMany(Array.from({ length: 330 }, () => ({ title: "row" })));
        const table = `"${store.table}"`;
        await driver.database.transaction(() => {
          const connection = driver.database.getConnection();
          for (const { id } of docs)
            void connection.prepare(`UPDATE ${table} SET "updatedAt" = ? WHERE "id" = ?`).run(1, id);
        });
        const wrote = `SELECT count(*) AS "rows", count(DISTINCT xmin::text) AS "commits" FROM ${table} WHERE "updatedAt" = 1`;
        const found = await driver.database.getConnection().prepare(wrote).get<Record<string, unknown>>();
        expect([Number(found?.rows), Number(found?.commits)]).toEqual([330, 1]);
      });

    test("work that still runs when one part of a transaction throws is refused for that, and none of it stored", async () => {
      const refused = new Error("the third is refused");
      const outcomes = new Map<number, unknown>();
      const heard: string[] = [];
      const part = async (idx: number) => {
        await store.find({ title: `part-${idx}` });
        if (idx % 2) await Bun.sleep(idx % 5);
        if (idx === 3) throw refused;
        await store.create({ title: `part-${idx}` });
        await driver.database.afterCommit(() => void heard.push(`part-${idx}`));
      };
      let parts: Promise<void>[] = [];
      const undone = driver.database.transaction(async () => {
        parts = Array.from({ length: 40 }, async (_, idx) => {
          await part(idx).then(
            () => outcomes.set(idx, "done"),
            (error: unknown) => {
              outcomes.set(idx, error);
              throw error;
            },
          );
        });
        await Promise.all(parts);
      });
      await expect(undone).rejects.toBe(refused);
      await Promise.allSettled(parts);
      const late = [...outcomes.values()].filter((outcome) => outcome !== "done" && outcome !== refused);
      expect(late.length).toBeGreaterThan(0);
      for (const error of late) expect(error).toMatchObject({ code: "transactionUndone", cause: refused });
      expect(outcomes.size).toBe(40);
      expect(await store.find({})).toHaveLength(0);
      expect(heard).toEqual([]);
      await store.create({ title: "after it" });
      expect(titlesOf(await store.find({}))).toEqual(["after it"]);
    });

    test("a post-commit hook that throws still lets the ones after it run, then reaches the caller", async () => {
      const seen: string[] = [];
      const transaction = driver.database.transaction(async () => {
        await store.create({ title: "committed" });
        await driver.database.afterCommit(() => {
          throw new Error("post-hook-failed");
        });
        await driver.database.afterCommit(() => {
          seen.push("later");
        });
      });
      await expect(transaction).rejects.toThrow("post-hook-failed");
      expect(seen).toEqual(["later"]);
      expect(titlesOf(await store.find({}))).toEqual(["committed"]);
    });

    test("a throwing afterCommit is logged, not thrown: the transaction keeps its value and later callbacks run", async () => {
      const ledger = ledgerOn(driver);
      const serviceErrors = spyOn(ledger.logger, "error").mockImplementation(() => undefined);
      try {
        const seen: string[] = [];
        const settled = await ledger.transaction(async () => {
          await store.create({ title: "committed" });
          await ledger.afterCommit(() => {
            throw new Error("service-hook-failed");
          });
          await ledger.afterCommit(() => {
            seen.push("later");
          });
          return "settled";
        });
        await ledger.afterCommit(() => {
          throw new Error("at-once-failed");
        });
        await ledger.afterCommit(() => {
          seen.push("after-at-once");
        });

        expect(settled).toBe("settled");
        expect(titlesOf(await store.find({}))).toEqual(["committed"]);
        expect(seen).toEqual(["later", "after-at-once"]);
        const messagesOf = (spy: typeof serviceErrors) => spy.mock.calls.map(([message]) => String(message));
        expect(messagesOf(serviceErrors)).toEqual([
          expect.stringContaining("service-hook-failed"),
          expect.stringContaining("at-once-failed"),
        ]);
      } finally {
        serviceErrors.mockRestore();
      }
    });

    // A transaction holding the row makes both writes read it as matching before either can take it.
    test("[PG-3] a conditional updateOne is a compare-and-set: of two racing writes, one applies", async () => {
      const { id } = await store.create({ title: "counter", score: 0 });
      let held!: () => void;
      const holding = new Promise<void>((resolve) => {
        held = resolve;
      });
      let release!: () => void;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      let holderPid = 0;
      const holder = driver.database.transaction(async () => {
        await store.updateOneByQuery({ id }, { note: "held" });
        if (onPostgres) holderPid = await backendPidOf(driver);
        held();
        await released;
      });
      await holding;
      const racers = [0, 1].map(() => store.updateOneByQuery({ id, score: 0 }, { score: 1 }));
      const queued = onPostgres ? await lockWaitersBehind(driver, holderPid, racers.length) : null;
      if (!onPostgres) await Bun.sleep(200);
      release();
      await holder;
      const counts = (await Promise.all(racers)).map(({ modifiedCount }) => modifiedCount);
      if (queued !== null) expect(queued).toBe(racers.length);
      expect(counts.sort()).toEqual([0, 1]);
      expect(await store.pickById(id)).toMatchObject({ score: 1, note: "held" });
    });

    // The late write waits on the row the takeover holds, then checks `where` against what the takeover committed.
    test("[PG-3] a conditional upsertById over a row another transaction holds checks the row it commits", async () => {
      const { id } = await store.create({ title: "lease", status: "a" });
      let held!: () => void;
      const holding = new Promise<void>((resolve) => {
        held = resolve;
      });
      let release!: () => void;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      let holderPid = 0;
      const holder = driver.database.transaction(async () => {
        await store.updateOneByQuery({ id }, { status: "b" });
        if (onPostgres) holderPid = await backendPidOf(driver);
        held();
        await released;
      });
      await holding;
      const late = store.upsertById({ id, title: "stale", status: "a" }, { where: { status: "a" } });
      const queued = onPostgres ? await lockWaitersBehind(driver, holderPid, 1) : null;
      if (!onPostgres) await Bun.sleep(200);
      release();
      await holder;
      if (queued !== null) expect(queued).toBe(1);
      expect(await late).toMatchObject({ modifiedCount: 0 });
      expect(await store.pickById(id)).toMatchObject({ title: "lease", status: "b" });
    });
  });

  for (const [storage, options] of isolationStorages(kind))
    describe(`sql isolation (${kind}, ${storage})`, () => {
      let driver: SqlDriver;
      let store: SqlDocumentStore;

      beforeEach(async () => {
        driver = await ConformanceEnv.openSqlDriver(kind, options);
        store = await storeOf(driver, confConstant, confDatabase);
      });
      afterEach(async () => {
        await driver?.close();
      });

      test("[SQ-1] two concurrent transactions both commit", async () => {
        const write = (title: string) =>
          driver.database.transaction(async () => {
            await store.create({ title });
            await Bun.sleep(10);
            await store.create({ title: `${title}-2` });
          });
        await Promise.all([write("first"), write("second")]);
        expect(titlesOf(await store.find({})).sort((a, b) => a.localeCompare(b))).toEqual([
          "first",
          "first-2",
          "second",
          "second-2",
        ]);
      });

      test("[SQ-2] a write from another request is not rolled back with a transaction", async () => {
        let entered!: () => void;
        const inside = new Promise<void>((resolve) => {
          entered = resolve;
        });
        const transaction = driver.database.transaction(async () => {
          await store.create({ title: "transaction-write" });
          entered();
          await Bun.sleep(20);
          throw new Error("rollback-probe");
        });
        await Promise.race([inside, transaction.catch(() => undefined)]);
        const outside = store.create({ title: "outside-write" });
        await expect(transaction).rejects.toThrow("rollback-probe");
        await outside;
        expect(titlesOf(await store.find({}))).toEqual(["outside-write"]);
      });

      test("[SQ-2] a write that waited out one transaction is not taken into the next and rolled back with it", async () => {
        let firstEntered!: () => void;
        const firstInside = new Promise<void>((resolve) => {
          firstEntered = resolve;
        });
        let releaseFirst!: () => void;
        const firstReleased = new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
        const first = driver.database.transaction(async () => {
          await store.create({ title: "first" });
          firstEntered();
          await firstReleased;
        });
        await firstInside;
        const outside = store.create({ title: "outside-write" });
        await Bun.sleep(10);
        let secondEntered!: () => void;
        const secondInside = new Promise<void>((resolve) => {
          secondEntered = resolve;
        });
        const second = driver.database.transaction(async () => {
          await store.create({ title: "second" });
          secondEntered();
          await Bun.sleep(20);
          throw new Error("rollback-probe");
        });
        const secondSettled = second.catch(() => undefined);
        releaseFirst();
        await first;
        await Promise.race([secondInside, secondSettled]);
        await outside;
        await expect(second).rejects.toThrow("rollback-probe");
        expect(titlesOf(await store.find({})).sort((a, b) => a.localeCompare(b))).toEqual(["first", "outside-write"]);
      });

      test("[SQ-2] a read from another request sees what is committed, not the rows an open transaction wrote", async () => {
        await store.create({ title: "committed" });
        const entered = new Gate();
        const release = new Gate();
        let readInside: string[] = [];
        const transaction = driver.database.transaction(async () => {
          await store.create({ title: "uncommitted" });
          readInside = titlesOf(await store.find({}));
          entered.open();
          await release.opened;
          throw new Error("rollback-probe");
        });
        await Promise.race([entered.opened, transaction.catch(() => undefined)]);
        const outside = [titlesOf(await store.find({})), await store.count({})];
        release.open();
        await expect(transaction).rejects.toThrow("rollback-probe");
        expect(readInside.sort((a, b) => a.localeCompare(b))).toEqual(["committed", "uncommitted"]);
        expect(outside).toEqual([["committed"], 1]);
        expect(titlesOf(await store.find({}))).toEqual(["committed"]);
      });

      test("[SQ-2] a read beside one transaction, then beside the next, sees the rows of neither", async () => {
        const first = holdingTransaction(driver, store, "first");
        await first.entered;
        const second = holdingTransaction(driver, store, "second");
        const besideFirst = titlesOf(await store.find({}));
        first.release();
        await expect(first.done).rejects.toThrow("rollback-probe");
        await second.entered;
        const besideSecond = titlesOf(await store.find({}));
        second.release();
        await expect(second.done).rejects.toThrow("rollback-probe");
        expect([besideFirst, besideSecond]).toEqual([[], []]);
      });

      test("[SQ-2] a read beside a transaction sees what the one before it committed", async () => {
        await driver.database.transaction(async () => {
          await store.create({ title: "first" });
        });
        const second = holdingTransaction(driver, store, "second");
        await second.entered;
        const beside = titlesOf(await store.find({}));
        second.release();
        await expect(second.done).rejects.toThrow("rollback-probe");
        expect(beside).toEqual(["first"]);
      });

      test("[SQ-2] a transaction that awaits reads begun outside it finishes", async () => {
        await store.create({ title: "committed" });
        const begun = new Gate();
        const helper = (async () => {
          const before = titlesOf(await store.find({}));
          await begun.opened;
          return [before, titlesOf(await store.find({}))];
        })();
        const read = await driver.database.transaction(async () => {
          await store.create({ title: "uncommitted" });
          begun.open();
          return await helper;
        });
        expect(read).toEqual([["committed"], ["committed"]]);
        expect(await store.count({})).toBe(2);
      });

      test("[SQ-2] two requests sharing one memoized read both finish when one awaits it inside a transaction", async () => {
        await store.create({ title: "committed" });
        const begun = new Gate();
        let memo: Promise<string[]> | undefined;
        const shared = () => {
          memo ??= begun.opened.then(async () => titlesOf(await store.find({})));
          return memo;
        };
        const plain = shared();
        const transacting = driver.database.transaction(async () => {
          await store.create({ title: "uncommitted" });
          begun.open();
          return await shared();
        });
        expect(await Promise.all([plain, transacting])).toEqual([["committed"], ["committed"]]);
      });

      test("[SQ-2] a transaction whose callback never settles holds up no read from another request", async () => {
        await store.create({ title: "committed" });
        const stuck = holdingTransaction(driver, store, "uncommitted");
        await stuck.entered;
        for (let request = 0; request < 3; request++) expect(titlesOf(await store.find({}))).toEqual(["committed"]);
        expect(await store.count({})).toBe(1);
        stuck.release();
        await expect(stuck.done).rejects.toThrow("rollback-probe");
      });

      test("[SQ-2] a transaction that rolls back lets the writes behind it through", async () => {
        const failing = holdingTransaction(driver, store, "rolled-back");
        await failing.entered;
        const write = store.create({ title: "outside-write" });
        failing.release();
        await expect(failing.done).rejects.toThrow("rollback-probe");
        await write;
        expect(titlesOf(await store.find({}))).toEqual(["outside-write"]);
      });

      test("loads of one tick are batched apart: inside a transaction they read its writes, outside none of them", async () => {
        const { id } = await store.create({ title: "committed" });
        const batches: number[] = [];
        const loader = idLoaderOn(driver, store, { onBatch: (size) => batches.push(size) });
        for (const insideFirst of [false, true]) {
          // Bound here, so the load the transaction makes in its own turn still comes from outside it.
          const loadOutside = AsyncLocalStorage.bind(() => loader.load(id));
          const entered = new Gate();
          const resume = new Gate();
          let outside!: Promise<{ title?: unknown } | null>;
          let inside: unknown[] = [];
          const transaction = driver.database.transaction(async () => {
            await store.updateOneByQuery({ id }, { title: "uncommitted" });
            entered.open();
            await resume.opened;
            const mine = [loader.load(id), loader.load(id)];
            if (insideFirst) outside = loadOutside();
            inside = (await Promise.all(mine)).map((doc) => doc?.title);
            throw new Error("rollback-probe");
          });
          await entered.opened;
          resume.open();
          if (!insideFirst) outside = loader.load(id);
          await expect(transaction).rejects.toThrow("rollback-probe");
          expect([insideFirst, inside, (await outside)?.title]).toEqual([
            insideFirst,
            ["uncommitted", "uncommitted"],
            "committed",
          ]);
        }
        expect(batches.sort((a, b) => a - b)).toEqual([1, 1, 1, 1]);
      });

      test("a loader that keeps its keys keeps none a transaction read, so a rolled-back row reaches no later caller", async () => {
        const { id } = await store.create({ title: "committed" });
        const loader = idLoaderOn(driver, store, { cache: true });
        const transaction = driver.database.transaction(async () => {
          const created = await store.create({ title: "rolled-back" });
          await store.updateOneByQuery({ id }, { title: "uncommitted" });
          const read = await loader.loadMany([id, created.id]);
          throw Object.assign(new Error("rollback-probe"), { created: created.id, read });
        });
        const failure = await transaction.catch(
          (error: Error & { created: string; read: { title?: unknown }[] }) => error,
        );
        expect(failure.read.map((doc) => doc.title)).toEqual(["uncommitted", "rolled-back"]);
        expect(await loader.loadMany([id, failure.created])).toMatchObject([{ title: "committed" }, null]);
      });
    });

  // Two requests — or two processes — holding the same document each change a different field.
  describe(`sql saves (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    const siblings: SqlDriver[] = [];

    beforeEach(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = await storeOf(driver, confConstant, confDatabase);
    });
    afterEach(async () => {
      for (const opened of siblings.splice(0)) await opened.close();
      await driver?.close();
    });

    test("[D4] a save writes the fields it changed and leaves the rest to other writers", async () => {
      const { id } = await store.create({ title: "Draft", score: 1, tags: ["a"] });
      const [first, second] = [await store.pickById(id), await store.pickById(id)];
      await first.set({ title: "Published", tags: ["a", "b"] }).save();
      await second.set({ score: 2 }).save();
      const saved = await store.pickById(id);
      expect([saved.title, saved.score, saved.tags]).toEqual(["Published", 2, ["a", "b"]]);
    });

    test("[D4] a document read through a list saves only what changed, from another process", async () => {
      const { id } = await store.create({ title: "Draft", score: 1 });
      const sibling = await driver.sibling();
      siblings.push(sibling);
      const elsewhere = await storeOf(sibling, confConstant, confDatabase);
      const [listed] = await store.find({});
      await (await elsewhere.pickById(id)).set({ score: 7 }).save();
      await listed.set({ note: "reviewed" }).save();
      const saved = await elsewhere.pickById(id);
      expect([saved.title, saved.score, saved.note]).toEqual(["Draft", 7, "reviewed"]);
    });

    test("[D4] a save hook sees the stored document with this save's changes, and what it derives is written", async () => {
      const seen: unknown[] = [];
      const schema = new DocumentSchema();
      schema.pre("save", function (this: { title?: string; score?: number; note?: string | null }) {
        seen.push([this.title, this.score]);
        this.note = `${this.title}:${this.score}`;
      });
      const hooked = await storeOf(driver, confConstant, confDatabase, schema);
      const { id } = await hooked.create({ title: "Draft", score: 1 });
      const stale = await hooked.pickById(id);
      await (await hooked.pickById(id)).set({ title: "Published" }).save();
      await stale.set({ score: 2 }).save();
      expect(seen.at(-1)).toEqual(["Published", 2]);
      expect((await hooked.pickById(id)).note).toBe("Published:2");
    });

    test("[L-1] a document handed to another process as text comes back as the same document", async () => {
      const created = await store.create({ title: "Draft", score: 3, tags: ["a"], meta: { nested: { n: 1 } } });
      const saved = await (await store.pickById(created.id)).set({ removedAt: null, note: "n" }).save();
      const sibling = await driver.sibling();
      siblings.push(sibling);
      const elsewhere = await storeOf(sibling, confConstant, confDatabase);
      const crossed = elsewhere.deserialize(store.serialize(saved));
      expect(crossed.id).toBe(saved.id);
      expect(crossed.createdAt.valueOf()).toBe(saved.createdAt.valueOf());
      expect([crossed.title, crossed.score, crossed.tags, crossed.meta, crossed.note]).toEqual([
        "Draft",
        3,
        ["a"],
        { nested: { n: 1 } },
        "n",
      ]);
    });

    test("[D4] a refreshed document saves only what changed after the refresh", async () => {
      const { id } = await store.create({ title: "Draft", score: 1 });
      const held = await store.pickById(id);
      await (await store.pickById(id)).set({ score: 2 }).save();
      await held.refresh();
      await (await store.pickById(id)).set({ score: 3 }).save();
      await held.set({ title: "Published" }).save();
      const saved = await store.pickById(id);
      expect([saved.title, saved.score]).toEqual(["Published", 3]);
    });

    test("changing an immutable field is a 400 naming the field, and the row keeps its value", async () => {
      const frozen = await storeOf(driver, frozenConstant, frozenDatabase);
      const { id } = await frozen.create({ label: "first", kind: "channel" });
      await expect(frozen.update(id, { kind: "dm" })).rejects.toMatchObject({
        message: "base.error.immutableField",
        statusCode: 400,
        data: { field: "kind" },
      });
      const held = await frozen.pickById(id);
      await expect(held.set({ kind: "dm", label: "renamed" }).save()).rejects.toMatchObject({
        data: { field: "kind" },
      });
      const stored = await frozen.pickById(id);
      expect([stored.kind, stored.label]).toEqual(["channel", "first"]);
      await held.set({ kind: "channel" }).save();
      expect((await frozen.pickById(id)).label).toBe("renamed");
    });

    const storeRawDoc = async (table: string, id: string, doc: Record<string, unknown>) =>
      await driver.database
        .getConnection()
        .execute(`UPDATE "${table}" SET "_doc" = ${driver.dialect.docValuePlaceholder()} WHERE "id" = ?`, [
          JSON.stringify(doc),
          id,
        ]);

    test("a model with a secret field fills a key its stored row lacks with the declared default", async () => {
      const vault = await storeOf(driver, vaultConstant, vaultDatabase);
      const { id } = await vault.create({ label: "Draft" });
      await storeRawDoc("vaultConf", id, { label: "Legacy" });
      const held = await vault.pickById(id);
      expect([held.label, held.status, held.hits]).toEqual(["Legacy", "open", 0]);
      expect([held.brief, held.hint, held.aliases, held.note]).toEqual(["", "", [], null]);
      expect(held).not.toHaveProperty("token");
    });

    test("a read through a select fills a missing key as a full read does, and keeps a stored null", async () => {
      const { id } = await store.create({ title: "Draft" });
      const fields = ["title", "status", "score", "rank", "note", "meta", "tags", "brief"];
      const select = Object.fromEntries(fields.map((field) => [field, true]));
      const readBoth = async () => {
        const docs = [await store.pickById(id), (await store.find({ id }, { select }))[0]];
        return docs.map((doc) => Object.fromEntries(fields.map((field) => [field, doc[field]])));
      };
      await storeRawDoc("dialectConf", id, { title: "Legacy" });
      const [full, selected] = await readBoth();
      expect(selected).toEqual(full);
      expect(selected?.brief).toBe("");

      await storeRawDoc("dialectConf", id, { title: "Legacy", brief: null });
      const [fullNull, selectedNull] = await readBoth();
      expect(selectedNull).toEqual(fullNull);
      expect(selectedNull?.brief).toBeNull();
    });

    test("[D4] a document read without its secret field saves only what changed, from another writer too", async () => {
      const vault = await storeOf(driver, vaultConstant, vaultDatabase);
      const { id } = await vault.create({ label: "Draft", token: "s3cret" });
      const held = await vault.pickById(id);
      expect(held.token).toBeUndefined();
      await vault.updateOneByQuery({ id }, { status: "claimed" });
      await vault.updateOneByQuery({ id }, { hits: createDocumentUpdateHelper().inc(2) });
      await held.set({ label: "Published" }).save();
      const [stored] = await vault.find({ id }, { select: { label: true, status: true, hits: true, token: true } });
      expect([stored.label, stored.status, stored.hits, stored.token]).toEqual(["Published", "claimed", 2, "s3cret"]);
    });

    test("[D4] a secret field a read left out is written once the document is given one", async () => {
      const vault = await storeOf(driver, vaultConstant, vaultDatabase);
      const { id } = await vault.create({ label: "Draft", token: "old" });
      await (await vault.pickById(id)).set({ token: "new" }).save();
      const [stored] = await vault.find({ id }, { select: { label: true, token: true } });
      expect([stored.label, stored.token]).toEqual(["Draft", "new"]);
    });

    test("[D4] a document read through a select saves only the field it changed", async () => {
      const { id } = await store.create({ title: "Draft", score: 1 });
      const [held] = await store.find({ id }, { select: { title: true, score: true } });
      await (await store.pickById(id)).set({ score: 4 }).save();
      await held.set({ title: "Published" }).save();
      const stored = await store.pickById(id);
      expect([stored.title, stored.score]).toEqual(["Published", 4]);
    });

    test("[D4] a refreshed document without its secret field saves only what changed after the refresh", async () => {
      const vault = await storeOf(driver, vaultConstant, vaultDatabase);
      const { id } = await vault.create({ label: "Draft" });
      const held = await vault.pickById(id);
      await held.refresh();
      await vault.updateOneByQuery({ id }, { status: "claimed" });
      await held.set({ label: "Published" }).save();
      const stored = await vault.pickById(id);
      expect([stored.label, stored.status]).toEqual(["Published", "claimed"]);
    });

    test("a document saved without ever being read is written whole, with one warning per model", async () => {
      const warn = spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      try {
        const vault = await storeOf(driver, vaultConstant, vaultDatabase);
        const { id } = await vault.create({ label: "Draft" });
        await vault.updateOneByQuery({ id }, { status: "claimed" });
        const built = vault.hydrate({ ...vault.hydrate({ label: "Built" }), id });
        await built.save();
        await vault.hydrate({ ...vault.hydrate({ label: "Again" }), id }).save();
        const stored = await vault.pickById(id);
        expect([stored.label, stored.status]).toEqual(["Again", "open"]);
        const warnings = warn.mock.calls.filter(([message]) => String(message).includes("vaultConf document"));
        expect(warnings).toHaveLength(1);
      } finally {
        warn.mockRestore();
      }
    });

    test("[D4] saving a document twice writes the second change only", async () => {
      const { id } = await store.create({ title: "Draft", score: 1 });
      const other = await store.pickById(id);
      const saved = await (await store.pickById(id)).set({ title: "Published" }).save();
      await other.set({ score: 5 }).save();
      await saved.set({ rank: 3 }).save();
      const stored = await store.pickById(id);
      expect([stored.title, stored.score, stored.rank]).toEqual(["Published", 5, 3]);
    });

    test("[D4] a rehydrated document is the one read, not the one held, and saves only what it changed", async () => {
      const { id } = await store.create({ title: "Draft", score: 1, tags: ["a"] });
      const held = await store.pickById(id);
      held.set({ title: "Refused, never saved" }).tags.push("b");
      const copy = store.rehydrate(held);
      expect(Object.getPrototypeOf(copy)).toBe(Object.getPrototypeOf(held));
      expect([copy.title, copy.tags]).toEqual(["Draft", ["a"]]);
      await store.updateOneByQuery({ id }, { rank: 2 });
      await copy.set({ score: 5 }).save();
      const stored = await store.pickById(id);
      expect([stored.title, stored.score, stored.rank, stored.tags]).toEqual(["Draft", 5, 2, ["a"]]);

      const vault = await storeOf(driver, vaultConstant, vaultDatabase);
      const { id: vaultId } = await vault.create({ label: "Draft", token: "s3cret" });
      await vault
        .rehydrate(await vault.pickById(vaultId))
        .set({ label: "Published" })
        .save();
      const [vaulted] = await vault.find({ id: vaultId }, { select: { label: true, token: true } });
      expect([vaulted.label, vaulted.token]).toEqual(["Published", "s3cret"]);

      await store.remove(id);
      const removed = store.rehydrate(await store.findOne({ id }, { withRemoved: true }));
      await expect(removed.set({ note: "edited" }).save()).rejects.toThrow("read-only: a removed dialectConf");
    });
  });

  describe(`sql removed rows (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    const removedAtOf = async (id: string) =>
      (await store.findOne({ id }, { withRemoved: true }))?.removedAt?.valueOf() as number | undefined;

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = await storeOf(driver, confConstant, confDatabase);
    });
    afterAll(async () => {
      await driver?.close();
    });
    beforeEach(async () => {
      await driver.database.getConnection().execute(`DELETE FROM "dialectConf"`);
    });

    test("a read skips a removed row unless it names { withRemoved: true }", async () => {
      await store.create({ title: "kept" });
      const { id } = await store.create({ title: "gone" });
      await store.remove(id);
      expect(titlesOf(await store.find({}))).toEqual(["kept"]);
      expect(
        titlesOf(await store.find({}, { withRemoved: true })).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      ).toEqual(["gone", "kept"]);
      expect(titlesOf(await store.find(q.exists("removedAt"), { withRemoved: true }))).toEqual(["gone"]);
      expect(await store.count({}, { withRemoved: true })).toBe(2);
      expect(await store.exists({ id })).toBeNull();
      expect(await store.exists({ id }, { withRemoved: true })).toBe(id);
      const removed = await store.findOne({ id }, { withRemoved: true });
      expect(removed?.title).toBe("gone");
      expect(dayjs.isDayjs(removed?.removedAt)).toBe(true);
    });

    test("removing several by id runs the hooks of each, writes the rows together and answers in the order of the ids", async () => {
      const ran: string[] = [];
      const schema = new DocumentSchema();
      const titleOf = (doc: unknown) => String((doc as { title: unknown }).title);
      schema.pre("remove", async function (this: unknown) {
        await Bun.sleep(2);
        ran.push(`pre ${titleOf(this)}`);
        if (titleOf(this) === "b") Object.assign(this as object, { status: "let go" });
      });
      schema.post("remove", function (this: unknown) {
        ran.push(`post ${titleOf(this)}`);
      });
      const hooked = await storeOf(driver, confConstant, confDatabase, schema);
      const ids: string[] = [];
      for (const title of ["a", "b", "c", "d"]) ids.push(String((await hooked.create({ title, status: "held" })).id));
      const [a, b, c, d] = ids as [string, string, string, string];
      const heard: string[] = [];
      const stop = hooked.onWrite((written) => {
        ran.push(`heard ${titleOf(written?.doc)}`);
        heard.push(`${titleOf(written?.doc)} ${!!written?.previous?.removedAt} ${!!written?.doc.removedAt}`);
      });
      let removed: Record<string, unknown>[] = [];
      const sent = await sentStatements(driver, async () => {
        removed = await hooked.removeMany([c, a, b, c]);
      });
      stop();
      expect(removed.map(({ id, status }) => [id, status])).toEqual([
        [c, "held"],
        [a, "held"],
        [b, "let go"],
      ]);
      expect(ran).toEqual([
        "pre c",
        "pre a",
        "pre b",
        ...["c", "a", "b"].map((title) => `heard ${title}`),
        "post c",
        "post a",
        "post b",
      ]);
      expect(heard).toEqual(["c false true", "a false true", "b false true"]);
      expect(sent.filter((sql) => sql.startsWith("UPDATE"))).toHaveLength(2);
      expect(titlesOf(await store.find({}))).toEqual(["d"]);
      expect((await store.findOne({ id: b }, { withRemoved: true }))?.status).toBe("let go");
      expect(await removedAtOf(a)).toBe((await removedAtOf(c)) as number);
      expect(await store.removeMany([])).toEqual([]);

      for (const missing of [a, "0123456789abcdef01234567"]) {
        ran.length = 0;
        const refusal = await store.removeMany([d, missing]).catch((error: unknown) => error);
        expect(refusal).toBeInstanceOf(NoDocumentError);
        expect((refusal as NoDocumentError).lookup).toEqual({ refName: store.table, id: missing });
        expect(ran).toEqual([]);
        expect(titlesOf(await store.find({}))).toEqual(["d"]);
      }
    });

    test("two removals that share rows wait in line: one stores and the other finds them gone", async () => {
      for (let round = 0; round < 5; round++) {
        const rows = await store.createMany(Array.from({ length: 1000 }, () => ({ title: "shared" })));
        const ids = rows.map(({ id }) => id);
        const both = await Promise.allSettled([store.removeMany(ids), store.removeMany([...ids].reverse())]);
        expect(both.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
        const refused = both.find((one): one is PromiseRejectedResult => one.status === "rejected");
        expect(refused?.reason).toBeInstanceOf(NoDocumentError);
        expect(await store.count({})).toBe(0);
      }
    });

    test("a removedAt window reads the rows removed inside it", async () => {
      const early = await store.create({ title: "early" });
      const late = await store.create({ title: "late" });
      await store.updateOneByQuery({ id: early.id }, { removedAt: dayjs().subtract(10, "day") });
      await store.updateOneByQuery({ id: late.id }, { removedAt: dayjs().subtract(1, "day") });
      const cutoff = dayjs().subtract(5, "day");
      expect(titlesOf(await store.find({ removedAt: q.gte(cutoff) }, { withRemoved: true }))).toEqual(["late"]);
      expect(await store.count({ removedAt: q.lt(cutoff) }, { withRemoved: true })).toBe(1);
    });

    test("a query only a removed row can match is refused without the flag; an IS NULL form is not", async () => {
      await store.create({ title: "live" });
      const refused = [
        q.exists("removedAt"),
        q.not(q.empty("removedAt")),
        { removedAt: q.gt(dayjs(0)) },
        { removedAt: q.ne(null) },
        { removedAt: { exists: true } },
        q.any({ title: "live" }, q.exists("removedAt")),
      ];
      for (const query of refused)
        await expect(store.find(query)).rejects.toThrow(
          /^find on "dialectConf" can never match \(.+\); pass \{ withRemoved: true \}$/,
        );
      await expect(store.count(q.exists("removedAt"))).rejects.toThrow('count on "dialectConf" can never match');
      await expect(store.exists({ removedAt: q.gte(dayjs(0)) })).rejects.toThrow("compares a value no live row holds");
      const allowed = [
        q.empty("removedAt"),
        q.missing("removedAt"),
        { removedAt: null },
        { removedAt: q.eq(null) },
        { removedAt: { empty: true } },
        { removedAt: { missing: true } },
        { removedAt: { exists: false } },
        q.not(q.exists("removedAt")),
      ];
      for (const query of allowed) expect(titlesOf(await store.find(query))).toEqual(["live"]);
    });

    test("an update reaches a removed row only with the flag, and leaves its removedAt", async () => {
      const { id } = await store.create({ title: "gone", score: 1 });
      const other = await store.create({ title: "other", status: "x" });
      const sibling = await store.create({ title: "sibling", status: "x" });
      await store.remove(id);
      await store.removeManyByQuery({ status: "x" });
      const removedAt = await removedAtOf(id);
      const removedQuery = q.all({ id }, q.exists("removedAt"));
      await expect(store.updateOneByQuery(removedQuery, { score: 2 })).rejects.toThrow(
        'updateOneByQuery on "dialectConf" can never match',
      );
      expect(await store.updateOneByQuery(removedQuery, { score: 2 }, { withRemoved: true })).toMatchObject({
        matchedCount: 1,
        modifiedCount: 1,
      });
      expect((await store.findOne({ id }, { withRemoved: true }))?.score).toBe(2);
      expect(await removedAtOf(id)).toBe(removedAt as number);

      await expect(store.updateManyByQuery(q.exists("removedAt"), { status: "y" })).rejects.toThrow(
        'updateManyByQuery on "dialectConf" can never match',
      );
      const { modifiedCount } = await store.updateManyByQuery(
        q.all({ status: "x" }, q.exists("removedAt")),
        { status: "y" },
        { withRemoved: true },
      );
      expect(modifiedCount).toBe(2);
      expect(await store.count({ status: "y" }, { withRemoved: true })).toBe(2);
      expect(await store.count({ status: "y" })).toBe(0);
      expect(await removedAtOf(other.id)).toBeTruthy();
      expect(await removedAtOf(sibling.id)).toBeTruthy();
    });

    test("removing an already-removed row changes nothing and keeps its removedAt", async () => {
      const { id } = await store.create({ title: "gone" });
      await store.remove(id);
      const removedAt = await removedAtOf(id);
      await Bun.sleep(5);
      expect((await store.removeManyByQuery({ id })).modifiedCount).toBe(0);
      expect((await store.removeOneByQuery({ id })).modifiedCount).toBe(0);
      expect(await removedAtOf(id)).toBe(removedAt as number);
      await expect(store.removeManyByQuery(q.exists("removedAt"))).rejects.toThrow(
        'removeManyByQuery on "dialectConf" can never match (removedAt exists asks for removed rows); a remove reaches live rows only',
      );
    });

    test("an upsert does not take the flag", async () => {
      await expect(
        store.updateOneByQuery({ title: "nobody" }, { score: 1 }, { upsert: true, withRemoved: true }),
      ).rejects.toThrow("takes upsert or { withRemoved: true }, not both");
      expect(await store.count({}, { withRemoved: true })).toBe(0);
    });

    test("a row revived with removedAt: null is read again, and found by q.search", async () => {
      const { id } = await store.create({ title: "Quarterly revenue report" });
      await store.remove(id);
      expect(titlesOf(await store.find(q.search("revenue")))).toEqual([]);
      await expect(store.find(q.search("revenue"), { withRemoved: true })).rejects.toThrow(
        'q.search() cannot see removed rows on "dialectConf"',
      );
      expect(await store.updateOneByQuery({ id }, { removedAt: null }, { withRemoved: true })).toMatchObject({
        modifiedCount: 1,
      });
      expect(titlesOf(await store.find({ id }))).toEqual(["Quarterly revenue report"]);
      expect(titlesOf(await store.find(q.search("revenue")))).toEqual(["Quarterly revenue report"]);
    });

    test("a removed document read with the flag is read-only; a live one saves", async () => {
      const live = await store.create({ title: "live" });
      const { id } = await store.create({ title: "gone" });
      await store.remove(id);
      const removed = await store.findOne({ id }, { withRemoved: true });
      await expect(removed.set({ note: "edited" }).save()).rejects.toThrow(
        "read-only: a removed dialectConf is revived with updateById(id, { removedAt: null }, { withRemoved: true })",
      );
      expect((await store.findOne({ id }, { withRemoved: true }))?.note).toBeNull();
      await (await store.findOne({ id: live.id }, { withRemoved: true })).set({ note: "saved" }).save();
      expect((await store.pickById(live.id)).note).toBe("saved");

      await store.updateOneByQuery({ id }, { removedAt: null }, { withRemoved: true });
      await removed.refresh();
      await removed.set({ note: "revived" }).save();
      expect((await store.pickById(id)).note).toBe("revived");
    });

    test("a projection reads a removed row with the flag, and the document is read-only too", async () => {
      const { id } = await store.create({ title: "gone", score: 3 });
      await store.remove(id);
      const [projected] = await store.find({ id }, { select: { title: true }, withRemoved: true });
      expect(projected?.title).toBe("gone");
      expect(dayjs.isDayjs(projected?.removedAt)).toBe(true);
      await expect(projected.set({ title: "edited" }).save()).rejects.toThrow("read-only: a removed dialectConf");
      expect(await store.find({ id }, { select: { title: true } })).toEqual([]);
    });
  });

  describe(`sql purge (${kind})`, () => {
    let driver: SqlDriver;
    let endEvenPace: () => void;
    let store: SqlDocumentStore;
    const sorted = (titles: string[]) => titles.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const oldRows = (length: number) =>
      Array.from({ length }, (_, idx) => ({
        id: createDocumentId(),
        createdAt: 1,
        updatedAt: 1,
        removedAt: null,
        _doc: { title: `row ${idx}`, status: "old", score: idx, meta: {}, tags: [] },
      }));

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = await storeOf(driver, confConstant, confDatabase);
      endEvenPace = evenPace();
    });
    afterAll(async () => {
      endEvenPace?.();
      await driver?.close();
    });
    beforeEach(async () => {
      await driver.database.getConnection().execute(`DELETE FROM "dialectConf"`);
    });

    test("a purge deletes every match, removed rows too, and answers how many", async () => {
      await store.create({ title: "kept", status: "fresh" });
      await store.create({ title: "live", status: "old" });
      const removed = await store.create({ title: "removed", status: "old" });
      await store.remove(removed.id);
      expect(await store.purgeManyByQuery({ status: "old" })).toBe(2);
      expect(titlesOf(await store.find({}, { withRemoved: true }))).toEqual(["kept"]);
      expect(await store.purgeManyByQuery({ status: "old" })).toBe(0);
    });

    test("q.exists on removedAt purges only the rows already removed, and leaves a live match", async () => {
      await store.create({ title: "live", status: "old" });
      const removed = await store.create({ title: "removed", status: "old" });
      await store.remove(removed.id);
      expect(await store.purgeManyByQuery(q.all({ status: "old" }, q.exists("removedAt")))).toBe(1);
      expect(titlesOf(await store.find({}, { withRemoved: true }))).toEqual(["live"]);
    });

    test("a removedAt window purges only the rows removed before it", async () => {
      await store.create({ title: "live" });
      const early = await store.create({ title: "early" });
      const late = await store.create({ title: "late" });
      await store.updateOneByQuery({ id: early.id }, { removedAt: dayjs().subtract(10, "day") });
      await store.updateOneByQuery({ id: late.id }, { removedAt: dayjs().subtract(1, "day") });
      expect(await store.purgeManyByQuery({ removedAt: q.lt(dayjs().subtract(5, "day")) })).toBe(1);
      expect(sorted(titlesOf(await store.find({}, { withRemoved: true })))).toEqual(["late", "live"]);
    });

    test("a purged row takes its search mirror row with it", async () => {
      const { id } = await store.create({ title: "Quarterly revenue report" });
      const mirrorRows = async () =>
        Number(
          (
            await driver.database
              .getConnection()
              .prepare(`SELECT COUNT(*) AS "count" FROM "search_doc" WHERE "ref" = 'dialectConf' AND "refId" = ?`)
              .get<{ count: number | string }>(id)
          )?.count,
        );
      expect(await mirrorRows()).toBe(1);
      expect(await store.purgeManyByQuery({ id })).toBe(1);
      expect(await mirrorRows()).toBe(0);
      expect(titlesOf(await store.find(q.search("revenue")))).toEqual([]);
    });

    test("a purge past one batch deletes every match", async () => {
      await store.importRows(oldRows(2_500));
      await store.create({ title: "kept" });
      expect(await store.purgeManyByQuery({ status: "old" })).toBe(2_500);
      expect(titlesOf(await store.find({}, { withRemoved: true }))).toEqual(["kept"]);
    });

    test("a purge with a limit deletes that many matches and leaves the rest", async () => {
      await store.importRows(oldRows(10));
      await store.create({ title: "kept" });
      expect(await store.purgeManyByQuery({ status: "old" }, { limit: 4 })).toBe(4);
      expect(await store.count({ status: "old" })).toBe(6);
      expect(await store.purgeManyByQuery({ status: "old" }, { limit: 0 })).toBe(0);
      expect(await store.purgeManyByQuery({ status: "old" }, { limit: 100 })).toBe(6);
      expect(titlesOf(await store.find({}, { withRemoved: true }))).toEqual(["kept"]);
    });

    test("a purge limit past one batch is honoured across batches", async () => {
      await store.importRows(oldRows(2_500));
      expect(await store.purgeManyByQuery({ status: "old" }, { limit: 1_500 })).toBe(1_500);
      expect(await store.count({ status: "old" })).toBe(1_000);
      expect(await store.purgeManyByQuery({ status: "old" }, {})).toBe(1_000);
    });

    test("a purge refuses a limit that is not a whole, non-negative number", async () => {
      await store.create({ title: "live", status: "old" });
      for (const limit of [-1, 1.5, Number.NaN])
        await expect(store.purgeManyByQuery({ status: "old" }, { limit })).rejects.toThrow(
          "takes a whole, non-negative limit",
        );
      expect(await store.count({ status: "old" })).toBe(1);
    });

    test.if(!onPostgres)("a purge lets a timer run after each batch, while the rest still waits", async () => {
      const remaining: number[] = [];
      //? A busy machine answers the count a batch late, one try or another; a purge that holds the loop never says 1,500.
      for (let tries = 0; tries < 5 && !remaining.includes(1_500); tries++) {
        await store.importRows(oldRows(2_500));
        setTimeout(() => {
          void store.count({ status: "old" }).then((count) => {
            remaining.push(count);
          });
        }, 0);
        expect(await store.purgeManyByQuery({ status: "old" })).toBe(2_500);
      }
      expect(remaining).toContain(1_500);
    });

    test("a purge looks for its rows once for many batches, and deletes them by their ids", async () => {
      await store.importRows(oldRows(2_500));
      const sent = await sentQueries(driver, async () => {
        expect(await store.purgeManyByQuery({ status: "old" })).toBe(2_500);
      });
      expect(sent.map(({ sql }) => sql.split(" ")[0])).toEqual(["SELECT", "DELETE", "DELETE", "DELETE"]);
      if (!onPostgres)
        expect(await queryPlanOf(driver, sent[1])).toStartWith("SEARCH dialectConf USING INDEX sqlite_auto");
      await store.importRows(oldRows(10_500));
      //? The search trigger's DELETE keeps the scan planned while its table was empty until the next analyze: 1 ms a row.
      if (onPostgres) await driver.database.getConnection().execute(`ANALYZE "search_doc"`);
      expect(await store.purgeManyByQuery({ status: "old" })).toBe(10_500);
      expect(await store.count({})).toBe(0);
    });

    test("a purge leaves a row that stopped matching after it was found", async () => {
      const rows = oldRows(1_500);
      const { id } = rows[rows.length - 1];
      await store.importRows(rows);
      const connection = driver.database.getConnection();
      const spy = spyOn(driver.database as { getConnection: () => AkanSqlClient }, "getConnection").mockReturnValue({
        execute: (sql, params) => connection.execute(sql, params),
        close: () => connection.close(),
        prepare: (sql) => {
          const statement = connection.prepare(sql);
          if (!sql.startsWith("DELETE")) return statement;
          const run = async (...params: unknown[]) => {
            const written = await statement.run(...params);
            spy.mockRestore();
            await store.updateOneByQuery({ id }, { status: "kept" });
            return written;
          };
          return Object.assign(Object.create(statement) as typeof statement, { run });
        },
      });
      try {
        expect(await store.purgeManyByQuery({ status: "old" })).toBe(1_499);
      } finally {
        spy.mockRestore();
      }
      expect((await store.find({})).map((row) => row.id)).toEqual([id]);
    });

    test("purges with a limit that run at once each take rows of their own", async () => {
      await store.importRows(oldRows(40));
      const purges = Array.from({ length: 8 }, () => store.purgeManyByQuery({ status: "old" }, { limit: 2 }));
      expect(await Promise.all(purges)).toEqual(new Array(8).fill(2));
      expect(await store.count({ status: "old" })).toBe(24);
    });

    test("a purge looks again when every row it found changed before it was deleted", async () => {
      await store.importRows(oldRows(60));
      const connection = driver.database.getConnection();
      let looks = 0;
      const spy = spyOn(driver.database as { getConnection: () => AkanSqlClient }, "getConnection").mockReturnValue({
        execute: (sql, params) => connection.execute(sql, params),
        close: () => connection.close(),
        prepare: (sql) => {
          const statement = connection.prepare(sql);
          if (!sql.startsWith('SELECT "id"') || looks++) return statement;
          const all = async (...params: unknown[]) => {
            const found = await statement.all<{ id: string }>(...params);
            spy.mockRestore();
            await store.updateManyByQuery({ id: q.oneOf(found.map(({ id }) => id)) }, { status: "kept" });
            return found;
          };
          return Object.assign(Object.create(statement) as typeof statement, { all });
        },
      });
      try {
        expect(await store.purgeManyByQuery({ status: "old" }, { limit: 10 })).toBe(10);
      } finally {
        spy.mockRestore();
      }
      expect(await store.count({ status: "kept" })).toBe(10);
      expect(await store.count({ status: "old" })).toBe(40);
    });

    test("a purge whose rows the database keeps deletes the others and warns how many are left", async () => {
      const connection = driver.database.getConnection();
      const rows = oldRows(5);
      await store.importRows(rows);
      const kept = `WHEN (OLD."id" IN (${rows.slice(0, 3).map(({ id }) => `'${id}'`)}))`;
      if (onPostgres)
        await connection.execute(
          `CREATE FUNCTION "keep_row"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$`,
        );
      await connection.execute(
        onPostgres
          ? `CREATE TRIGGER "keep" BEFORE DELETE ON "dialectConf" FOR EACH ROW ${kept} EXECUTE FUNCTION "keep_row"()`
          : `CREATE TRIGGER "keep" BEFORE DELETE ON "dialectConf" ${kept} BEGIN SELECT RAISE(IGNORE); END`,
      );
      const warnings: string[] = [];
      const removeSink = Logger.addSink((entry) => void warnings.push(entry.plainMessage), { minLevel: "warn" });
      try {
        expect(await store.purgeManyByQuery({ status: "old" }, { limit: 5 })).toBe(2);
        expect(
          warnings.filter((text) => text.includes("deleted 2 rows") && text.includes("3 rows still")),
        ).toHaveLength(1);
      } finally {
        removeSink();
        await connection.execute(`DROP TRIGGER "keep"${onPostgres ? ` ON "dialectConf"` : ""}`);
      }
      expect(await store.purgeManyByQuery({ status: "old" })).toBe(3);
    });

    test("a purge refuses a query that matches every row, and one with q.search()", async () => {
      await store.create({ title: "Quarterly revenue report" });
      for (const query of [{}, q.all(), q.all({}, q.when(false, { status: "old" })), q.any(), q.any({}, { score: 1 })])
        await expect(store.purgeManyByQuery(query)).rejects.toThrow(
          'purgeManyByQuery on "dialectConf" matches every row; a purge cannot be undone, so name a condition',
        );
      await expect(store.purgeManyByQuery(q.search("revenue"))).rejects.toThrow(
        'q.search() cannot be used in purgeManyByQuery on "dialectConf"',
      );
      expect(await store.count({})).toBe(1);
    });

    test("a purge inside a transaction rolls back with it", async () => {
      await store.create({ title: "old", status: "old" });
      await expect(
        driver.database.transaction(async () => {
          expect(await store.purgeManyByQuery({ status: "old" })).toBe(1);
          throw new Error("rolled back");
        }),
      ).rejects.toThrow("rolled back");
      expect(titlesOf(await store.find({}))).toEqual(["old"]);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("sql conformance")) describeDriver(kind);
