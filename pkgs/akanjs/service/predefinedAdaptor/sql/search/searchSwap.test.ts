import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Int } from "akanjs/base";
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
import { SqlDocumentStore } from "../SqlDocumentStore";

class SwapInput extends via((f) => ({ headline: f(String, { text: "title" }) })) {}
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

describe("a new search index beside the one in place", () => {
  let driver: SqlDriver;
  let servers: SqlDriver[];
  let warned: string[];
  let warn: ReturnType<typeof spyOn<Logger, "warn">>;

  const storeOf = async (server: SqlDriver) => {
    const store = new SqlDocumentStore(server.database, constant, model, new DocumentSchema(), server.dialect);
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
    return rows.map(({ name, sql }) => `${name}: ${/tokenize='([^']+)'/.exec(sql)?.[1]}`);
  };
  const found = async (store: SqlDocumentStore) => (await store.findIds(q.search("kenny"), { limit: 1000 })).length;

  beforeEach(async () => {
    warned = [];
    warn = spyOn(Logger.prototype, "warn").mockImplementation((line: string) => void warned.push(line));
    servers = [];
    driver = await ConformanceEnv.openSqlDriver("sqlite", { search: { tokenizer: "unicode61" } });
    const store = await storeOf(driver);
    for (let idx = 0; idx < ROWS; idx++) await store.create({ headline: `Kenny ${idx} ${text}` });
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
    const next = await start(TOKENIZER.next);
    const refused = spyOn(next.database, "renameTable").mockRejectedValue(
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
});
