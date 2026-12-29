import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { AkanError, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  createDocumentQueryHelper,
  createDocumentUpdateHelper,
  type DatabaseCls,
  DatabaseRegistry,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../test/conformance";
import { evenPace } from "./rowPace.fixture";
import { queryPlanOf, sentQueries } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { SqliteDatabase } from "./SqliteDatabase";
import type { AkanSqlClient } from "./types";

const q = createDocumentQueryHelper();
const u = createDocumentUpdateHelper();

class BatchInput extends via((f) => ({
  title: f(String, { text: "title" }),
  status: f(String),
  rank: f(Int, { default: 0 }),
  code: f(String).optional(),
  tags: f([String]),
})) {}
class BatchObject extends via(BatchInput, () => ({})) {}
class BatchLight extends via(BatchObject, ["title", "status"] as const, () => ({})) {}
class BatchFull extends via(BatchObject, BatchLight, () => ({})) {}
class BatchInsight extends via(BatchFull, (f) => ({
  count: f(Int, { default: 0, accumulate: {} }),
  waiting: f(Int, { default: 0, accumulate: { status: "waiting" } }),
  total: f(Int, { default: 0, accumulate: { $sum: "rank" } }),
})) {}
const batchConstant = ConstantRegistry.buildModel(
  "batchConf",
  BatchInput,
  BatchObject,
  BatchFull,
  BatchLight,
  BatchInsight,
  { BatchInput, BatchObject, BatchFull, BatchLight, BatchInsight },
);
class BatchFilter extends from(BatchFull, () => ({ query: {}, sort: {} })) {}
class BatchDoc extends by(BatchFull) {}
class BatchModel extends into(BatchDoc, BatchFilter, batchConstant, () => ({})) {}
const batchDatabase = DatabaseRegistry.buildModel(
  "batchConf",
  BatchInput as unknown as DatabaseCls<InstanceType<typeof BatchInput>>,
  BatchDoc,
  BatchModel,
  BatchObject,
  BatchInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  BatchFilter,
);
const schemaOf = () =>
  new DocumentSchema()
    .index({ removedAt: 1, status: 1, createdAt: -1 })
    .index({ removedAt: 1, tags: 1, createdAt: -1 })
    .index({ code: 1 }, { unique: true });

const idOf = (idx: number) => idx.toString(16).padStart(24, "0");
const inBatches = { batches: true };
const waiting = { status: "waiting" };

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a write in batches (${kind})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    const storeOf = async (from: SqlDriver) => {
      const opened = new SqlDocumentStore(from.database, batchConstant, batchDatabase, schemaOf(), from.dialect);
      await opened.ensure();
      return opened;
    };
    const fill = async (length: number, doc: object = {}, from = 1) => {
      await store.importRows(
        Array.from({ length }, (_, idx) => ({
          id: idOf(from + idx),
          createdAt: 1,
          updatedAt: 1,
          removedAt: null,
          _doc: { title: `order ${from + idx}`, status: "waiting", rank: 0, tags: [], ...doc },
        })),
      );
      if (kind === "sqlite") return;
      //? A trigger keeps the scan planned while the table it writes to was empty until the next analyze: 1 ms a row.
      const connection = driver.database.getConnection();
      const named = connection.prepare(
        `SELECT quote_ident(tablename) AS "name" FROM pg_tables WHERE schemaname = current_schema()`,
      );
      for (const { name } of await named.all<{ name: string }>()) await connection.execute(`ANALYZE ${name}`);
    };
    const stored = async (id: string) => (await store.findOne({ id }, { withRemoved: true })) as Record<string, any>;
    const mirrored = async () => {
      const statement = driver.database
        .getConnection()
        .prepare(`SELECT count(*) AS "count" FROM "search_doc" WHERE "ref" = 'batchConf'`);
      return Number((await statement.get<{ count: number | string }>())?.count);
    };
    /** Runs `meanwhile` before the write of each batch is sent, told which one it is; the batch then took `heldMs`. */
    const besides = async <T>(
      meanwhile: (batch: number) => Promise<unknown>,
      write: () => Promise<T>,
      heldMs = (_batch: number) => 0,
    ): Promise<T> => {
      const database = driver.database as { getConnection: () => AkanSqlClient };
      const connect = database.getConnection.bind(driver.database);
      let batches = 0;
      let isMeanwhile = false;
      const spy = spyOn(database, "getConnection").mockImplementation(() => {
        const connection = connect();
        if (isMeanwhile) return connection;
        return {
          execute: (sql, params) => connection.execute(sql, params),
          close: () => connection.close(),
          prepare: (sql, options) => {
            const statement = connection.prepare(sql, options);
            if (!sql.startsWith(`UPDATE "batchConf"`)) return statement;
            return {
              get heldMs() {
                return heldMs(batches - 1);
              },
              get: async (...params) => await statement.get(...params),
              all: async (...params) => await statement.all(...params),
              run: async (...params) => {
                isMeanwhile = true;
                await meanwhile(batches++).finally(() => {
                  isMeanwhile = false;
                });
                return await statement.run(...params);
              },
            };
          },
        };
      });
      try {
        return await write();
      } finally {
        spy.mockRestore();
      }
    };

    let endEvenPace: () => void;
    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
      store = await storeOf(driver);
      endEvenPace = evenPace();
    });
    afterAll(async () => {
      endEvenPace?.();
      await driver?.close();
    });
    beforeEach(async () => {
      await driver.database.getConnection().execute(`DELETE FROM "batchConf"`);
    });

    test("writes every match a thousand at a time after one look, and answers how many", async () => {
      await fill(2_500);
      await fill(3, { status: "done" }, 9_000);
      for (const [write, left] of [
        [async () => await store.updateManyByQuery(waiting, { status: "expired" }, inBatches), 2_503],
        [async () => await store.removeManyByQuery({ status: "expired" }, inBatches), 3],
      ] as const) {
        let written: unknown;
        const sent = await sentQueries(driver, async () => {
          written = await write();
        });
        expect(written).toEqual({ acknowledged: true, matchedCount: 2_500, modifiedCount: 2_500 });
        const turn = kind === "sqlite" ? ["SELECT", "UPDATE"] : ["UPDATE"];
        expect(sent.map(({ sql }) => sql.split(" ")[0])).toEqual(["SELECT", ...turn, ...turn, ...turn]);
        if (kind === "sqlite")
          expect(await queryPlanOf(driver, sent[2])).toStartWith("SEARCH batchConf USING INDEX sqlite_auto");
        expect(await store.count({})).toBe(left);
      }
      expect(await store.count({}, { withRemoved: true })).toBe(2_503);
      expect(await store.updateManyByQuery(waiting, { rank: 1 }, inBatches)).toMatchObject({ modifiedCount: 0 });
    });

    test.if(kind === "sqlite")("lets a timer run after each batch, while the rest still waits", async () => {
      const seen: number[] = [];
      //? A busy machine answers the count a batch late, one try or another; a write that holds the loop never says 1,500.
      for (let tries = 0; tries < 5 && !seen.includes(1_500); tries++) {
        await fill(2_500);
        setTimeout(() => void store.count(waiting).then((count) => seen.push(count)), 0);
        await store.updateManyByQuery(waiting, { status: "expired" }, inBatches);
      }
      expect(seen).toContain(1_500);
    });

    test("leaves a row that stopped matching after it was found, and does not count it", async () => {
      await fill(1_500);
      const id = idOf(1_500);
      const written = await besides(
        async (batch) => batch === 1 && (await store.update(id, { status: "paid" })),
        async () => await store.updateManyByQuery(waiting, { status: "expired" }, inBatches),
      );
      expect(written.modifiedCount).toBe(1_499);
      expect((await stored(id)).status).toBe("paid");
      expect(await store.count({ status: "expired" })).toBe(1_499);
    });

    test("writes a row that begins to match only where it has not looked yet", async () => {
      await fill(10_500);
      const [passed, ahead] = [idOf(5), idOf(20_000)];
      await store.update(passed, { status: "draft" });
      const written = await besides(
        async (batch) => {
          if (batch !== 1) return;
          await store.update(passed, { status: "waiting" });
          await fill(1, {}, 20_000);
        },
        async () => await store.updateManyByQuery(waiting, { status: "expired" }, inBatches),
      );
      expect(written.modifiedCount).toBe(10_500);
      expect([(await stored(passed)).status, (await stored(ahead)).status]).toEqual(["waiting", "expired"]);
    }, 30_000);

    test("finds few rows in a large table, with no index for the filter and through one", async () => {
      await fill(10_000, { rank: 1 });
      await fill(10_000, { tags: ["common"] }, 10_001);
      await fill(3, { rank: 7, tags: ["late"] }, 20_001);
      await store.update(idOf(10_000), { rank: 7 });
      await store.update(idOf(3), { rank: 7 });
      const looks = async (query: object, write: object) => {
        let modified = 0;
        const sent = await sentQueries(driver, async () => {
          modified = (await store.updateManyByQuery(query, write, inBatches)).modifiedCount;
        });
        return { modified, looks: sent.filter(({ sql }) => sql.startsWith("SELECT")).length };
      };
      const isWalk = kind === "sqlite";
      expect(await looks({ rank: 7 }, { title: "seven" })).toEqual({ modified: 5, looks: isWalk ? 6 : 1 });
      expect(await looks({ tags: "late" }, { title: "late" })).toEqual({ modified: 3, looks: 1 });
      expect(await looks({ tags: "common" }, { title: "common" })).toMatchObject({ modified: 10_000 });
      expect(await looks({ status: "waiting", rank: 7 }, { status: "paid" })).toMatchObject({ modified: 5 });
      expect([await store.count({ title: "common" }), await store.count({ status: "paid" })]).toEqual([10_000, 5]);
    }, 30_000);

    test.if(kind === "sqlite")(
      "passes no more rows in one look than it may find",
      async () => {
        await fill(30_000);
        await fill(5, { rank: 7, tags: ["late"] }, 30_001);
        await fill(4, { status: "done", rank: 7 }, 40_001);
        const counted = driver.database
          .getConnection()
          .prepare(`SELECT count(*) AS "rows" FROM "batchConf" WHERE "id" > ? AND "id" <= ?`);
        const lookedFor = async (query: object, modified: number) => {
          const sent = await sentQueries(driver, async () => {
            expect((await store.updateManyByQuery(query, { title: "seven" }, inBatches)).modifiedCount).toBe(modified);
          });
          const looks = sent.filter(({ sql }) => sql.startsWith("SELECT"));
          const ways = { indexes: 0, pieces: 0, edges: 0, windows: 0 };
          for (const { sql, params } of looks) {
            if (/ LIMIT 10001$/.test(sql) && !sql.includes("rank")) ways.indexes++;
            else if (/WHERE "id" > \? ORDER BY "id" LIMIT 1 OFFSET \?$/.test(sql)) ways.edges++;
            else if (sql.includes("json_each(?)")) {
              expect(JSON.parse(String(params[0])).length).toBeLessThanOrEqual(1_000);
              ways.pieces++;
            } else {
              const [from, until] = [params[0], sql.includes(`"id" <= ?`) ? params[1] : "g"];
              expect(Number((await counted.get<{ rows: number }>(from, until))?.rows)).toBeLessThanOrEqual(10_000);
              ways.windows++;
            }
          }
          return ways;
        };
        const walk = { edges: 4, windows: 4, pieces: 0 };
        expect(await lookedFor({ status: "waiting", rank: 7 }, 5)).toEqual({ ...walk, indexes: 1 });
        expect(await lookedFor({ rank: 7 }, 9)).toEqual({ ...walk, indexes: 0 });
        const isShort = { edges: 0, windows: 0, indexes: 1 };
        expect(await lookedFor({ status: "waiting", createdAt: q.gt(1) }, 0)).toEqual({ ...isShort, pieces: 0 });
        expect(await lookedFor({ status: "done", rank: 7 }, 4)).toEqual({ ...isShort, pieces: 1 });
        expect(await lookedFor({ status: q.oneOf(["done", "none"]) }, 4)).toEqual({ ...isShort, pieces: 1 });
        expect(await lookedFor({ status: "waiting", rank: 7, tags: "late" }, 5)).toEqual({ ...isShort, pieces: 0 });
        const twice = q.all({ createdAt: q.gte(0) }, { createdAt: q.gt(0) }, { status: "done", rank: 7 });
        expect(await lookedFor(twice, 4)).toEqual({ ...walk, indexes: 0 });
      },
      30_000,
    );

    test.if(kind === "sqlite")(
      "misses no row where the database is vacuumed between two batches",
      async () => {
        await fill(1_500, { status: "done" });
        await fill(2_500, {}, 1_501);
        await store.purgeManyByQuery({ status: "done" });
        const { modifiedCount } = await besides(
          async (batch) => {
            if (batch === 1) await (driver.database as SqliteDatabase).vacuum();
          },
          async () => await store.updateManyByQuery(waiting, { rank: u.inc(1) }, inBatches),
        );
        expect([modifiedCount, await store.count({ rank: 1 })]).toEqual([2_500, 2_500]);
      },
      30_000,
    );

    test("looks for nothing where the filter lists the ids, and tests the rest of it", async () => {
      await fill(2_500);
      await store.update(idOf(1_200), { status: "paid" });
      await store.removeManyByQuery({ id: idOf(7) });
      const listed = Array.from({ length: 2_200 }, (_, idx) => idOf(idx + 1));
      const query = { id: q.oneOf([...listed, listed[0], "no such id"]), status: "waiting" };
      const sent = await sentQueries(driver, async () => {
        const written = await store.updateManyByQuery(query, { rank: u.inc(1) }, inBatches);
        expect(written.modifiedCount).toBe(2_198);
      });
      expect(sent.map(({ sql }) => sql.split(" ")[0])).toEqual(["UPDATE", "UPDATE", "UPDATE"]);
      expect([await store.count({ rank: 1 }), await store.count({ rank: 0 })]).toEqual([2_198, 301]);
      const revive = { ...inBatches, withRemoved: true };
      expect((await store.updateManyByQuery({ id: idOf(7) }, { removedAt: null }, revive)).modifiedCount).toBe(1);
      expect((await store.removeManyByQuery({ id: q.oneOf([]) }, inBatches)).modifiedCount).toBe(0);
      expect((await store.removeManyByQuery({ id: q.oneOf(listed) }, inBatches)).modifiedCount).toBe(2_200);
    });

    test("begins with few rows on SQLite, and takes more after a quick batch and fewer after a long one", async () => {
      await fill(2_500);
      const written: number[] = [];
      endEvenPace();
      await besides(
        async () => written.push(await store.count({ rank: 1 })),
        async () => await store.updateManyByQuery(waiting, { rank: 1 }, inBatches),
        (batch) => [0, 99, 0, 201, 1_000, 150, 0][batch] ?? 0,
      ).finally(() => (endEvenPace = evenPace()));
      expect(written).toEqual(kind === "sqlite" ? [0, 100, 300, 700, 1_500, 1_900, 2_100, 2_300] : [0, 1_000, 2_000]);
      expect(await store.count({ rank: 1 })).toBe(2_500);
    });

    test.if(kind === "sqlite")("does not take its wait for another writer for a long batch", async () => {
      await fill(1);
      const statement = driver.database.getConnection().prepare(`UPDATE "batchConf" SET "updatedAt" = 2`);
      const holder = Promise.withResolvers<void>();
      const held = driver.database.transaction(async () => {
        holder.resolve();
        await Bun.sleep(300);
      });
      await holder.promise;
      const askedAt = performance.now();
      await statement.run();
      const ms = performance.now() - askedAt;
      expect(statement.heldMs).toBeGreaterThan(0);
      expect(ms - (statement.heldMs ?? ms)).toBeGreaterThan(200);
      await held;
    });

    test("writes a row once that two elements of its list find in different batches", async () => {
      await fill(150, { tags: ["red", "blue"] });
      endEvenPace();
      const either = { tags: q.oneOf(["red", "blue"]) };
      const { modifiedCount } = await store
        .updateManyByQuery(either, { rank: u.inc(1) }, inBatches)
        .finally(() => (endEvenPace = evenPace()));
      expect([modifiedCount, await store.count({ rank: 1 })]).toEqual([150, 150]);
    });

    test("writes a row that still matches afterwards once, also where another such write runs beside it", async () => {
      await fill(10_500);
      const raise = async () => await store.updateManyByQuery(waiting, { rank: u.inc(1) }, inBatches);
      expect((await raise()).modifiedCount).toBe(10_500);
      expect(await store.count({ rank: 1 })).toBe(10_500);
      const both = await Promise.all([raise(), raise()]);
      expect(both.map(({ modifiedCount }) => modifiedCount)).toEqual([10_500, 10_500]);
      expect(await store.count({ rank: 3 })).toBe(10_500);
    }, 30_000);

    test("keeps what it wrote before it was stopped, and another process finishes the rest", async () => {
      await fill(3_500);
      const other = await driver.sibling();
      try {
        const elsewhere = await storeOf(other);
        for (const [write, left] of [
          [
            async (by: SqlDocumentStore) => await by.updateManyByQuery(waiting, { status: "expired" }, inBatches),
            3_500,
          ],
          [async (by: SqlDocumentStore) => await by.removeManyByQuery({ status: "expired" }, inBatches), 0],
        ] as const) {
          const heard: unknown[] = [];
          const stop = store.onWrite((written) => heard.push(written));
          const stopped = besides(
            async (batch) => {
              if (batch === 2) throw new Error("stopped-probe");
            },
            async () => await write(store),
          );
          expect(await stopped.catch((error: unknown) => error)).toMatchObject({
            message: "stopped-probe",
            writtenRows: 2_000,
          });
          stop();
          expect(heard).toEqual([undefined, undefined]);
          expect((await write(elsewhere)).modifiedCount).toBe(1_500);
          expect((await write(elsewhere)).modifiedCount).toBe(0);
          expect([await store.count({}), await mirrored()]).toEqual([left, left]);
        }
      } finally {
        await other.close();
      }
    }, 30_000);

    test("is refused inside a transaction before anything is written", async () => {
      await fill(3);
      for (const write of [
        async () => await store.updateManyByQuery(waiting, { status: "expired" }, inBatches),
        async () => await store.removeManyByQuery(waiting, inBatches),
      ]) {
        const error = await driver.database.transaction(write).catch((error: unknown) => error);
        expect(error).toBeInstanceOf(AkanError);
        expect(error).toMatchObject({ code: "invalidQuery", message: expect.stringContaining("inside a transaction") });
      }
      //? Refused before a statement is sent: Postgres would refuse every statement after a failed one.
      await driver.database.transaction(async () => {
        await expect(store.removeManyByQuery(waiting, inBatches)).rejects.toThrow("{ batches: true }");
        await store.updateManyByQuery({ id: idOf(1) }, { status: "paid" });
      });
      expect(await store.count(waiting)).toBe(2);
    });

    test("shows a count, an insight and a search each batch as it is stored, here and in another process", async () => {
      await fill(2_500, { rank: 2 });
      const other = await driver.sibling();
      try {
        const elsewhere = await storeOf(other);
        const read = async (by: SqlDocumentStore) => {
          const insight = (await by.insight({})) as { waiting: number; total: number };
          const found = await by.findIds(q.search("expired"));
          return [await by.count(waiting), insight.waiting, insight.total, found.length];
        };
        const after = (rows: number) => [2_500 - rows, 2_500 - rows, 5_000 - 2 * rows, rows];
        for (let turn = 0; turn < 3; turn++)
          expect([await read(store), await read(elsewhere)]).toEqual([after(0), after(0)]);
        await besides(
          async (batch) => {
            const seen = [await read(store), await read(elsewhere), await read(store)];
            expect(seen).toEqual(Array(3).fill(after(batch * 1_000)));
          },
          async () =>
            await store.updateManyByQuery(waiting, { status: "expired", title: "expired order", rank: 0 }, inBatches),
        );
        expect([await read(store), await read(elsewhere)]).toEqual([after(2_500), after(2_500)]);
      } finally {
        await other.close();
      }
    }, 30_000);

    test("tells its listeners after each batch that wrote something", async () => {
      await fill(2_500);
      const heard: number[] = [];
      const stop = store.onWrite(() => heard.push(1));
      await store.updateManyByQuery(waiting, { rank: 1 }, inBatches);
      expect(heard).toHaveLength(3);
      await store.removeManyByQuery({ status: "none such" }, inBatches);
      expect(heard).toHaveLength(3);
      await store.purgeManyByQuery(waiting);
      expect(heard).toHaveLength(6);
      stop();
    });

    test("dates each row by the batch it was written in", async () => {
      await fill(1_500);
      let between = 0;
      await besides(
        async (batch) => {
          if (batch !== 0) return;
          await Bun.sleep(5);
          between = Date.now();
        },
        async () => await store.removeManyByQuery(waiting, inBatches),
      );
      const [first, last] = [await stored(idOf(1)), await stored(idOf(1_500))];
      expect(first.removedAt.valueOf()).toBeLessThan(between);
      expect(last.removedAt.valueOf()).toBeGreaterThanOrEqual(between);
      expect(last.updatedAt.valueOf()).toBeGreaterThanOrEqual(between);
    });

    test("takes a scope, an untouched updatedAt and an element of a list as one statement does", async () => {
      await fill(1_200, { tags: ["late"] });
      await store.removeManyByQuery({ id: idOf(7) });
      const removedAt = (await stored(idOf(7))).removedAt.valueOf();
      const untouched = { ...inBatches, touch: false };
      expect((await store.updateManyByQuery({ tags: "late" }, { rank: 4 }, untouched)).modifiedCount).toBe(1_199);
      expect([(await stored(idOf(7))).rank, (await stored(idOf(8))).updatedAt.valueOf()]).toEqual([0, 1]);
      expect((await store.removeManyByQuery({ tags: "late" }, inBatches)).modifiedCount).toBe(1_199);
      expect((await stored(idOf(7))).removedAt.valueOf()).toBe(removedAt);
      const revived = await store.updateManyByQuery(
        { tags: "late" },
        { removedAt: null },
        { ...inBatches, withRemoved: true },
      );
      expect([revived.modifiedCount, await store.count({ tags: "late" })]).toEqual([1_200, 1_200]);
    });

    test("answers a taken unique value and a search as one statement does", async () => {
      await fill(1_100);
      const taken = await store
        .updateManyByQuery(waiting, { code: "same" }, inBatches)
        .catch((error: unknown) => error);
      expect(taken).toMatchObject({ statusCode: 409 });
      expect(taken).not.toHaveProperty("writtenRows");
      expect(await store.count(q.all(waiting, q.exists("code")))).toBe(0);
      await expect(store.updateManyByQuery(q.search("order"), { rank: 1 }, inBatches)).rejects.toThrow(
        "q.search() cannot be used in updateManyByQuery",
      );
    });

    test("refuses an update one statement refuses, also where no row matches", async () => {
      for (const update of [{ title: null }, { rank: u.inc(Number.NaN) }, { nosuch: 1 }]) {
        const [once, batched] = await Promise.all(
          [{}, inBatches].map(
            async (options) =>
              await store.updateManyByQuery(waiting, update, options).then(
                () => null,
                ({ code, message }: AkanError) => ({ code, message }),
              ),
          ),
        );
        expect(once).not.toBeNull();
        expect(batched).toEqual(once);
      }
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("a write in batches")) describeDriver(kind);
