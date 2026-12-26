import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { ID, Int } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  type DatabaseCls,
  DatabaseRegistry,
  documentQueryHelper as q,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver } from "../../../../test/conformance";
import type { SqliteDatabase } from "../../database.adaptor";
import { SearchIndex } from "../../searchIndex";
import { SqlDocumentStore } from "../SqlDocumentStore";
import { SqliteSearchFile } from "../SqliteSearchFile";
import { BackfillPace } from "./backfillPace";
import { FtsReplacement } from "./ftsReplacement";

class SwapInput extends via((f) => ({
  headline: f(String, { text: "title" }),
  team: f(ID, { default: "0".repeat(24) }),
})) {}
class SwapObject extends via(SwapInput, () => ({})) {}
class SwapLight extends via(SwapObject, ["headline"] as const, () => ({})) {}
class SwapFull extends via(SwapObject, SwapLight, () => ({})) {}
class SwapInsight extends via(SwapFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const constant = ConstantRegistry.buildModel("searchSwap", SwapInput, SwapObject, SwapFull, SwapLight, SwapInsight, {
  SwapInput,
  SwapObject,
  SwapFull,
  SwapLight,
  SwapInsight,
});
class SwapFilter extends from(SwapFull, () => ({ query: {}, sort: {} })) {}
class SwapDoc extends by(SwapFull) {}
class SwapModel extends into(SwapDoc, SwapFilter, constant, () => ({})) {}
const model = DatabaseRegistry.buildModel(
  "searchSwap",
  SwapInput as unknown as DatabaseCls<InstanceType<typeof SwapInput>>,
  SwapDoc,
  SwapModel,
  SwapObject,
  SwapInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  SwapFilter,
);

const TOKENIZER = { next: "unicode61 remove_diacritics 0", other: "unicode61 remove_diacritics 1" };
//* So long that no start writes a new index of them by itself.
const text = Array.from({ length: 2000 }, (_, idx) => `word${idx}`).join(" ");
const ROWS = 40;
const TEAMS = ["a".repeat(24), "b".repeat(24)];

describe("a new search index beside the one in place", () => {
  let driver: SqlDriver;
  let servers: SqlDriver[];
  let warned: string[];
  let warn: ReturnType<typeof spyOn<Logger, "warn">>;

  const storeOf = async (server: SqlDriver) => {
    const schema = new DocumentSchema().index({ team: 1, createdAt: -1 });
    const store = new SqlDocumentStore(server.database, constant, model, schema, server.dialect);
    await store.ensure();
    return store;
  };
  const start = async (tokenizer: string) => {
    const server = await driver.sibling({ tokenizer });
    servers.push(server);
    //? The SQLite of macOS alone has it on.
    await server.database.getConnection().execute("PRAGMA legacy_alter_table = OFF");
    const store = await storeOf(server);
    const look = async () => await server.database.getSearchIndex()?.retryPending();
    return { database: server.database as SqliteDatabase, store, look };
  };
  const inPlace = async () => {
    const rows = await driver.database
      .getConnection()
      .prepare(
        `SELECT "name", "sql" FROM "sqlite_master" WHERE "name" IN ('search_fts', 'search_fts_next') ORDER BY "name"`,
      )
      .all<{ name: string; sql: string }>();
    return rows.map(({ name, sql }) => `${name}: ${/tokenize='(.+)'\)$/.exec(sql)?.[1].replaceAll("''", "'")}`);
  };
  const found = async (store: SqlDocumentStore) => (await store.findIds(q.search("kenny"), { limit: 1000 })).length;

  const foundOf = async (store: SqlDocumentStore, team: string) =>
    (await store.findIds(q.all({ team }, q.search("kenny")), { limit: 1000 })).length;
  const open = async (tokenizer: string) => {
    driver = await ConformanceEnv.openSqlDriver("sqlite", { search: { tokenizer } });
    const store = await storeOf(driver);
    for (let idx = 0; idx < ROWS; idx++)
      await store.create({ headline: `Kenny ${idx} ${text}`, team: TEAMS[idx % TEAMS.length] });
    return store;
  };

  beforeEach(() => {
    warned = [];
    warn = spyOn(Logger.prototype, "warn").mockImplementation((line: string) => void warned.push(line));
    servers = [];
  });
  afterEach(async () => {
    for (const server of servers) await server.close();
    await driver.close();
    warn.mockRestore();
  });

  test.each([
    ["a view on a table that is gone", [`CREATE VIEW "own" AS SELECT "x" FROM "gone"`]],
    ["a view on a column that is gone", [`CREATE VIEW "own" AS SELECT "gone"."x" FROM "searchSwap" AS "gone"`]],
    ["a view on the index itself", [`CREATE VIEW "own" AS SELECT rowid FROM "search_fts"`]],
    [
      "a trigger into a table that is gone",
      [
        `CREATE TABLE "mine" ("x")`,
        `CREATE TRIGGER "own" AFTER INSERT ON "mine" BEGIN INSERT INTO "gone" VALUES (new."x"); END`,
      ],
    ],
  ])("takes its place where the app has %s", async (_, own) => {
    await open("unicode61");
    for (const sql of own) await driver.database.getConnection().execute(sql);
    const next = await start(TOKENIZER.next);
    expect(await inPlace()).toEqual(["search_fts: unicode61", `search_fts_next: ${TOKENIZER.next}`]);
    expect(await found(next.store)).toBe(ROWS);
    await next.look();
    expect([await inPlace(), warned]).toEqual([[`search_fts: ${TOKENIZER.next}`], []]);
    await next.store.create({ headline: "Kenny again" });
    expect(await found(next.store)).toBe(ROWS + 1);

    const connection = next.database.getConnection();
    expect(await connection.prepare("PRAGMA legacy_alter_table").get()).toEqual({ legacy_alter_table: 0 });
    const kept = await connection.prepare(`SELECT "sql" FROM "sqlite_master" WHERE "name" = 'own'`).get();
    expect(kept).toEqual({ sql: own.at(-1) as string });
  });

  test("is given up where SQLite refuses it again and again, with the one in place whole", async () => {
    await open("unicode61");
    const next = await start(TOKENIZER.next);
    const refused = spyOn(next.database.searchFile, "renameTable").mockRejectedValue(
      Object.assign(new Error("no such column: x"), { code: "SQLITE_ERROR" }),
    );
    await next.look();
    await next.look();
    expect(warned).toEqual(Array(2).fill("The new search index is tried again: no such column: x"));
    expect([await inPlace(), await found(next.store)]).toEqual([
      ["search_fts: unicode61", `search_fts_next: ${TOKENIZER.next}`],
      ROWS,
    ]);

    await next.look();
    expect(warned.at(-1)).toMatch(/could not be put in place \(no such column: x\).+ is given up\. .+ next start/);
    expect(await inPlace()).toEqual(["search_fts: unicode61"]);
    await next.look();
    expect(refused).toHaveBeenCalledTimes(3);
    await next.store.create({ headline: "Kenny again" });
    expect([warned.length, await found(next.store)]).toEqual([3, ROWS + 1]);
  });

  test.each([
    ["another setting", [TOKENIZER.other]],
    ["another setting, and then with this one", [TOKENIZER.other, TOKENIZER.next]],
  ])("is not put in place half filled where a start with %s begins it anew meanwhile", async (_, tokenizers) => {
    await open("unicode61");
    const first = await start(TOKENIZER.next);
    const later: Awaited<ReturnType<typeof start>>[] = [];
    const connection = first.database.getConnection();
    const statements = spyOn(first.database, "getConnection").mockReturnValue(
      Object.assign(Object.create(connection), {
        execute: async (sql: string, params?: unknown[]) => {
          const done = await connection.execute(sql, params);
          if (!later.length && sql.startsWith('INSERT INTO "search_fts_next"'))
            for (const tokenizer of tokenizers) later.push(await start(tokenizer));
          return done;
        },
      }),
    );
    await first.look();
    statements.mockRestore();
    const last = later.at(-1);
    expect(last).toBeDefined();
    expect((await inPlace()).at(0)).toBe("search_fts: unicode61");
    expect([await found(first.store), await last?.store.count(q.search("kenny"))]).toEqual([ROWS, ROWS]);

    await last?.look();
    expect(await inPlace()).toEqual([`search_fts: ${tokenizers.at(-1)}`]);
    expect([await found(first.store), await last?.store.count(q.search("kenny"))]).toEqual([ROWS, ROWS]);
  });

  describe.each([
    ["trigram", "unicode61"],
    ["unicode61 categories 'L* N* Co'", "unicode61"],
    ["unicode61", "trigram"],
  ])("from %s to %s", (earlier, next) => {
    const wholeFor = async (store: SqlDocumentStore) => {
      expect([await found(store), await foundOf(store, TEAMS[0]), await foundOf(store, TEAMS[1])]).toEqual([
        ROWS,
        ROWS / 2,
        ROWS / 2,
      ]);
      expect(await store.count(q.all({ team: TEAMS[0] }, q.search("kenny")))).toBe(ROWS / 2);
    };

    test("is searched whole by a value of a field where the disk has no room for the new one", async () => {
      await open(earlier);
      const disk = spyOn(SqliteSearchFile.prototype, "disk").mockReturnValue({ free: 0, held: 0, spare: 0 });
      try {
        const { store } = await start(next);
        expect(await inPlace()).toEqual([`search_fts: ${earlier}`]);
        await wholeFor(store);
      } finally {
        disk.mockRestore();
      }
    });

    test("is searched whole after the new one is given up", async () => {
      await open(earlier);
      const { database, store, look } = await start(next);
      await wholeFor(store);
      spyOn(database.searchFile, "disk").mockReturnValue({ free: 0, held: 0, spare: 0 });
      await look();
      expect(await inPlace()).toEqual([`search_fts: ${earlier}`]);
      expect(await database.getSearchIndex()?.ensureRef(constant, model)).toBe(true);
      await wholeFor(store);
    });

    test("is searched whole by a server that runs on while another swaps the new one in", async () => {
      const earlierStore = await open(earlier);
      const { store, look } = await start(next);
      await wholeFor(earlierStore);
      await look();
      expect(await inPlace()).toEqual([`search_fts: ${next}`]);
      await wholeFor(store);
      await wholeFor(earlierStore);
    });
  });

  test("is taken as it is by a server that looks for the rest while another puts it in place", async () => {
    await open("unicode61");
    const late = await start(TOKENIZER.next);
    const first = await start(TOKENIZER.next);
    const connection = late.database.getConnection();
    let isSwapped = false;
    const spied = spyOn(late.database, "getConnection").mockReturnValue(
      Object.assign(Object.create(connection), {
        prepare: (sql: string) => {
          const statement = connection.prepare(sql);
          if (isSwapped || !/^SELECT 1 FROM "_akan_meta" WHERE "key" LIKE/.test(sql)) return statement;
          isSwapped = true;
          return Object.assign(Object.create(statement), {
            get: async (...params: unknown[]) => {
              const claimed = await statement.get(...params);
              await first.look();
              return claimed;
            },
          });
        },
      }),
    );
    await late.look();
    expect([await inPlace(), warned]).toEqual([[`search_fts: ${TOKENIZER.next}`], []]);
    spied.mockRestore();
    expect([isSwapped, await foundOf(late.store, TEAMS[0])]).toEqual([true, ROWS / 2]);
    const plan = late.database
      .getSearchIndex()
      ?.join(
        { ref: "searchSwap", text: "kenny", prefix: false, columns: undefined, weights: [10, 1, 3, 0] },
        { team: TEAMS[0] },
      );
    expect(plan?.params[0]).toContain(TEAMS[0]);
  });

  test("is filled in steps that no wait for other requests makes smaller", async () => {
    await open("unicode61");
    //? As after an earlier release: without it the rows are only copied, and not written anew.
    await driver.database.getConnection().execute(`DELETE FROM "_akan_meta" WHERE "key" = 'search:ref:searchSwap'`);
    const now = performance.now.bind(performance);
    let waited = 0;
    const clock = spyOn(performance, "now").mockImplementation(() => now() + waited);
    const isOpen = FtsReplacement.prototype.isOpen;
    const asked = spyOn(FtsReplacement.prototype, "isOpen").mockImplementation(async function (this: FtsReplacement) {
      waited += 10_000;
      return await isOpen.call(this);
    });
    const took = spyOn(BackfillPace.prototype, "took");
    const written = spyOn(SearchIndex.prototype, "reconcileRef");
    try {
      const { store, look } = await start(TOKENIZER.next);
      await look();
      const steps = took.mock.calls.map(([ms]) => ms);
      expect([written.mock.calls.length, steps.length > 1]).toEqual([1, true]);
      expect(Math.max(...steps)).toBeLessThan(10_000);
      expect([await inPlace(), await found(store)]).toEqual([[`search_fts: ${TOKENIZER.next}`], ROWS]);
    } finally {
      for (const spied of [written, took, asked, clock]) spied.mockRestore();
    }
  });

  describe("and the drop of the one in place", () => {
    const whole = async (store: SqlDocumentStore) => {
      expect([await inPlace(), await found(store), await foundOf(store, TEAMS[0])]).toEqual([
        [`search_fts: ${TOKENIZER.next}`],
        ROWS,
        ROWS / 2,
      ]);
    };
    const statementsOf = (database: SqliteDatabase, onStatement: (sql: string) => void) => {
      const connection = database.getConnection();
      return spyOn(database, "getConnection").mockReturnValue(
        Object.assign(Object.create(connection), {
          execute: async (sql: string, params?: unknown[]) => {
            onStatement(sql);
            return await connection.execute(sql, params);
          },
          prepare: (sql: string) => {
            onStatement(sql);
            return connection.prepare(sql);
          },
        }),
      );
    };
    const isReading = (sql: string) => /"search_fts_(data|docsize)" WHERE "id" > \?/.test(sql);
    const isDrop = (sql: string) => sql === 'DROP TABLE IF EXISTS "search_fts"';

    test("comes after all of it was read a little at a time", async () => {
      await open("unicode61");
      const { database, store, look } = await start(TOKENIZER.next);
      const pages = await database
        .getConnection()
        .prepare(
          `SELECT (SELECT count(*) FROM "search_fts_data") AS "data", (SELECT count(*) FROM "search_fts_docsize") AS "size"`,
        )
        .get<{ data: number; size: number }>();
      const read: string[] = [];
      const spied = statementsOf(database, (sql) => void (isReading(sql) || isDrop(sql) ? read.push(sql) : null));
      await look();
      spied.mockRestore();
      expect(read.at(-1)).toBe('DROP TABLE IF EXISTS "search_fts"');
      const limits = (table: string) =>
        read
          .filter((sql) => sql.includes(`"search_fts_${table}"`))
          .reduce((sum, sql) => sum + Number(/LIMIT (\d+)/.exec(sql)?.[1]), 0);
      expect(limits("data")).toBeGreaterThanOrEqual(pages?.data ?? Infinity);
      expect(limits("docsize")).toBeGreaterThanOrEqual(pages?.size ?? Infinity);
      expect(Number(/LIMIT (\d+)/.exec(read[0])?.[1])).toBeLessThan(100);
      await whole(store);
    });

    test("goes on where the reading fails", async () => {
      await open("unicode61");
      const { database, store, look } = await start(TOKENIZER.next);
      let failed = 0;
      const spied = statementsOf(database, (sql) => {
        if (!isReading(sql)) return;
        failed++;
        throw new Error("disk I/O error");
      });
      await look();
      spied.mockRestore();
      expect([failed, warned]).toEqual([1, []]);
      await whole(store);
    });

    test("is left to the next start where that one is larger than the memory for it", async () => {
      await open("unicode61");
      const memory = spyOn(process, "constrainedMemory").mockReturnValue(64 * 1024);
      const drops: string[] = [];
      const told: string[] = [];
      const info = spyOn(Logger.prototype, "info").mockImplementation((line: string) => void told.push(line));
      const running = await start(TOKENIZER.next);
      const spied = statementsOf(running.database, (sql) => void (isDrop(sql) ? drops.push(sql) : null));
      try {
        await running.look();
        await running.look();
      } finally {
        memory.mockRestore();
        spied.mockRestore();
        info.mockRestore();
      }
      const large = told.filter((line) => line.includes("the next start does that"));
      expect(large).toEqual([expect.stringMatching(/"search_fts", has about [1-9]\d* MB, .+ takes away 1 MB at most/)]);
      const both = ["search_fts: unicode61", `search_fts_next: ${TOKENIZER.next}`];
      expect([drops, warned, await inPlace(), await found(running.store)]).toEqual([[], [], both, ROWS]);
      const added = await running.store.create({ headline: "Kenny again", team: TEAMS[0] });
      await running.store.updateOneByQuery({ id: added.id }, { headline: "Kenny anew" });

      const next = await start(TOKENIZER.next);
      expect(await inPlace()).toEqual([`search_fts: ${TOKENIZER.next}`]);
      for (const { store } of [next, running])
        expect([await found(store), await foundOf(store, TEAMS[0]), await store.count(q.search("anew"))]).toEqual([
          ROWS + 1,
          ROWS / 2 + 1,
          1,
        ]);
      expect(await next.store.count(q.search("again"))).toBe(0);
    });

    test("is done by the start after a server that was stopped in the middle of it", async () => {
      await open("unicode61");
      const first = await start(TOKENIZER.next);
      const cut = spyOn(first.database.searchFile, "renameTable").mockRejectedValue(new Error("stopped"));
      await first.look();
      cut.mockRestore();
      expect(await inPlace()).toEqual(["search_fts: unicode61", `search_fts_next: ${TOKENIZER.next}`]);
      const { store } = await start(TOKENIZER.next);
      await whole(store);
    });

    test("is not done by a start that finds a row missing in the new one", async () => {
      await open("unicode61");
      const memory = spyOn(process, "constrainedMemory").mockReturnValue(64 * 1024);
      const first = await start(TOKENIZER.next);
      await first.look();
      memory.mockRestore();
      const row = await driver.database
        .getConnection()
        .prepare(`SELECT max("fid") AS "fid" FROM "search_doc"`)
        .get<{ fid: number }>();
      const values = `SELECT 'delete', "fid", "title", "desc", "tag", "filter", "scope" FROM "search_doc" WHERE "fid" = ${row?.fid}`;
      await driver.database
        .getConnection()
        .execute(
          `INSERT INTO "search_fts_next"("search_fts_next", rowid, "title", "desc", "tag", "filter", "scope") ${values}`,
        );
      const both = ["search_fts: unicode61", `search_fts_next: ${TOKENIZER.next}`];
      const again = await start(TOKENIZER.next);
      expect(await inPlace()).toEqual(both);
      await again.look();
      await whole(again.store);
    });

    test("does not fail a start that cannot do it", async () => {
      await open("unicode61");
      const memory = spyOn(process, "constrainedMemory").mockReturnValue(64 * 1024);
      const first = await start(TOKENIZER.next);
      await first.look();
      memory.mockRestore();
      const refused = spyOn(SqliteSearchFile.prototype, "renameTable").mockRejectedValue(
        new Error("no such column: x"),
      );
      const { store, look } = await start(TOKENIZER.next);
      expect(warned).toEqual(["The new search index of an earlier start is tried again later: no such column: x"]);
      expect([await inPlace(), await found(store)]).toEqual([
        ["search_fts: unicode61", `search_fts_next: ${TOKENIZER.next}`],
        ROWS,
      ]);
      refused.mockRestore();
      await look();
      await whole(store);
    });
  });
});
