import { Database, type SQLQueryBindings } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { ID, Int } from "akanjs/base";
import { Logger } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  type DatabaseCls,
  DatabaseRegistry,
  documentQueryHelper,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { type AkanSqlClient, type AkanSqlStatement, SqlDocumentStore } from "./database.adaptor";
import {
  DEFAULT_SEARCH_MAX_LENGTH,
  DEFAULT_SEARCH_MAX_TERMS,
  DEFAULT_SEARCH_WEIGHTS,
  DEFAULT_TOKENIZER,
  Fts5SearchEngine,
  parseSearchEnabled,
  SearchIndex,
} from "./searchIndex";
import type { SearchIndexFile } from "./sql/search/types";

class SearchHistory extends via((f) => ({
  action: f(String, { text: "tag" }),
  labels: f([String], { text: "tag" }),
  count: f(Int, { default: 0 }),
})) {}
class SearchTestInput extends via((f) => ({
  headline: f(String, { text: "title" }),
  summary: f(String, { text: "desc" }).optional(),
  keywords: f([String], { text: "tag" }),
  cover: f(ID, { text: "thumb" }).optional(),
  orgId: f(ID, { text: "filter" }).optional(),
  histories: f([SearchHistory]),
})) {}
class SearchTestObject extends via(SearchTestInput, (f) => ({
  secretToken: f.secret(String).optional(),
})) {}
class SearchTestLight extends via(SearchTestObject, ["headline"] as const, () => ({})) {}
class SearchTestFull extends via(SearchTestObject, SearchTestLight, () => ({})) {}
class SearchTestInsight extends via(SearchTestFull, (f) => ({
  count: f(Int, { default: 0, accumulate: {} }),
})) {}
const searchTestConstant = ConstantRegistry.buildModel(
  "searchIndexTest",
  SearchTestInput,
  SearchTestObject,
  SearchTestFull,
  SearchTestLight,
  SearchTestInsight,
  { SearchTestInput, SearchTestObject, SearchTestFull, SearchTestLight, SearchTestInsight, SearchHistory },
);
class SearchTestFilter extends from(SearchTestFull, () => ({ query: {}, sort: {} })) {}
class SearchTestDoc extends by(SearchTestFull) {}
class SearchTestModel extends into(SearchTestDoc, SearchTestFilter, searchTestConstant, () => ({})) {}
const searchTestDatabase = DatabaseRegistry.buildModel(
  "searchIndexTest",
  SearchTestInput as unknown as DatabaseCls<InstanceType<typeof SearchTestInput>>,
  SearchTestDoc,
  SearchTestModel,
  SearchTestObject,
  SearchTestInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  SearchTestFilter,
);

const TABLE = "searchIndexTest";

class TestClient implements AkanSqlClient {
  constructor(readonly db: Database) {}
  async execute(sql: string, params: unknown[] | Record<string, unknown> = []) {
    const values = Array.isArray(params) ? params : Object.values(params);
    return this.db.query(sql).run(...(values as SQLQueryBindings[]));
  }
  prepare(sql: string): AkanSqlStatement {
    const statement = this.db.query(sql);
    return {
      run: async (...params: unknown[]) => statement.run(...(params as SQLQueryBindings[])),
      get: async <Row = Record<string, unknown>>(...params: unknown[]) =>
        (statement.get(...(params as SQLQueryBindings[])) as Row | null) ?? null,
      all: async <Row = Record<string, unknown>>(...params: unknown[]) =>
        statement.all(...(params as SQLQueryBindings[])) as Row[],
    };
  }
  async close() {
    this.db.close();
  }
}

class TestOwner {
  readonly client: TestClient;
  constructor(readonly db: Database) {
    this.client = new TestClient(db);
    db.run(
      `CREATE TABLE IF NOT EXISTS "_akan_meta" ("key" TEXT PRIMARY KEY NOT NULL, "value" TEXT NOT NULL, "updatedAt" INTEGER NOT NULL)`,
    );
    db.run(
      `CREATE TABLE IF NOT EXISTS "${TABLE}" ("id" TEXT PRIMARY KEY NOT NULL, "createdAt" INTEGER NOT NULL,
        "updatedAt" INTEGER NOT NULL, "removedAt" INTEGER, "_doc" TEXT NOT NULL)`,
    );
  }
  getConnection() {
    return this.client;
  }
  getMeta(key: string) {
    return (this.db.query(`SELECT "value" FROM "_akan_meta" WHERE "key" = ?`).get(key) as { value: string } | null)
      ?.value;
  }
  async setMeta(key: string, value: string) {
    this.db
      .query(
        `INSERT INTO "_akan_meta" ("key", "value", "updatedAt") VALUES (?, ?, ?)
         ON CONFLICT("key") DO UPDATE SET "value" = excluded."value"`,
      )
      .run(key, value, Date.now());
  }
  listMeta(prefix: string) {
    return this.db
      .query(`SELECT "key", "value" FROM "_akan_meta" WHERE substr("key", 1, ?) = ?`)
      .all(prefix.length, prefix) as { key: string; value: string }[];
  }
  async deleteMeta(key: string) {
    this.db.query(`DELETE FROM "_akan_meta" WHERE "key" = ?`).run(key);
  }
}

interface DocInput {
  headline: string;
  summary?: string;
  keywords?: string[];
  cover?: string;
  orgId?: string;
  histories?: { action: string; labels?: string[]; count: number }[];
}

let owner: TestOwner;
let db: Database;

const insert = (id: string, doc: DocInput) => {
  db.query(`INSERT INTO "${TABLE}" ("id","createdAt","updatedAt","removedAt","_doc") VALUES (?,?,?,NULL,?)`).run(
    id,
    1,
    1,
    JSON.stringify(doc),
  );
};

const mirror = (id: string) =>
  (db.query(`SELECT * FROM "search_doc" WHERE "ref" = ? AND "refId" = ?`).get(TABLE, id) as Record<
    string,
    string
  > | null) ?? undefined;

const matchIds = (expression: string) =>
  (
    db
      .query(
        `SELECT d."refId" AS rid FROM "search_fts" JOIN "search_doc" d ON d."fid" = "search_fts"."rowid"
         WHERE "search_fts" MATCH ? AND d."ref" = ? ORDER BY rank`,
      )
      .all(expression, TABLE) as { rid: string }[]
  ).map((row) => row.rid);

const storeOwnerFor = (index: SearchIndex) => ({
  getConnection: () => owner.getConnection(),
  getSearchIndex: () => index,
  getMeta: (key: string) => owner.getMeta(key),
  setMeta: (key: string, value: string) => owner.setMeta(key, value),
  listMeta: (prefix: string) => owner.listMeta(prefix),
  deleteMeta: (key: string) => owner.deleteMeta(key),
  afterCommit: async (fn: () => unknown) => {
    await fn();
  },
});

const openStore = async ({ enabled = true } = {}) => {
  const index = new SearchIndex(owner as never, { enabled, tokenizer: DEFAULT_TOKENIZER });
  await index.ensureSchema();
  const store = new SqlDocumentStore(
    storeOwnerFor(index) as never,
    searchTestConstant as never,
    searchTestDatabase as never,
    new DocumentSchema(),
  );
  await store.ensure();
  return store;
};

const build = async ({ enabled = true, tokenizer = DEFAULT_TOKENIZER } = {}) => {
  const index = new SearchIndex(owner as never, { enabled, tokenizer, startWaitMs: 60_000 });
  await index.ensureSchema();
  await index.ensureRef(searchTestConstant as never, searchTestDatabase as never);
  return index;
};

beforeEach(() => {
  db = new Database(":memory:", { strict: true, create: true });
  owner = new TestOwner(db);
});

describe("parseSearchEnabled", () => {
  test("defaults to enabled when unset", () => {
    expect(parseSearchEnabled(undefined)).toBe(true);
    expect(parseSearchEnabled("")).toBe(true);
    expect(parseSearchEnabled("  ")).toBe(true);
  });

  test("accepts 1/true and 0/false in any case", () => {
    expect(parseSearchEnabled("1")).toBe(true);
    expect(parseSearchEnabled("TRUE")).toBe(true);
    expect(parseSearchEnabled("0")).toBe(false);
    expect(parseSearchEnabled("False")).toBe(false);
  });

  test("throws on an unrecognised value rather than defaulting", () => {
    expect(() => parseSearchEnabled("ture")).toThrow('Invalid AKAN_SEARCH_ENABLED value: "ture"');
    expect(() => parseSearchEnabled("yes")).toThrow("Use 1/true or 0/false");
  });
});

describe("Fts5SearchEngine.matchExpression", () => {
  test("quotes every term so fts5 syntax in user input stays literal", () => {
    expect(Fts5SearchEngine.matchExpression("hello world")).toBe('"hello" "world"');
    expect(Fts5SearchEngine.matchExpression('he"llo')).toBe('"he""llo"');
    expect(Fts5SearchEngine.matchExpression("-foo AND")).toBe('"-foo" "AND"');
    expect(Fts5SearchEngine.matchExpression("  ")).toBe(null);
  });

  test("marks only the last term as a prefix", () => {
    expect(Fts5SearchEngine.matchExpression("ken par", { prefix: true })).toBe('"ken" "par"*');
  });

  test("parenthesises the term list so a column filter covers all of it", () => {
    expect(Fts5SearchEngine.matchExpression("ken par", { columns: ["title", "desc"] })).toBe(
      '{title desc} : ("ken" "par")',
    );
  });

  test("produces expressions sqlite accepts for input that would otherwise raise", async () => {
    await build();
    insert("a1", { headline: "Kenny Park" });
    for (const raw of ['hello"', "a AND", "*", "NEAR(", "-hello", "foo:bar"]) {
      const expression = Fts5SearchEngine.matchExpression(raw);
      expect(() => (expression ? matchIds(expression) : [])).not.toThrow();
    }
  });
});

describe("SearchIndex.join", () => {
  const queryOf = (text: string) => ({
    ref: "searchTest",
    text,
    prefix: false,
    columns: undefined,
    weights: DEFAULT_SEARCH_WEIGHTS,
  });
  const words = (count: number) => Array.from({ length: count }, (_, idx) => `w${idx}`).join(" ");

  test("joins text up to the term and length limits, as it did before them", async () => {
    const index = await build();
    const atLimit = index.join(queryOf(words(DEFAULT_SEARCH_MAX_TERMS)));
    const columns = ["title", "desc", "tag", "filter"] as const;
    expect(atLimit?.params).toEqual([
      Fts5SearchEngine.matchExpression(words(DEFAULT_SEARCH_MAX_TERMS), { columns }),
      "searchTest",
    ]);
    expect(index.join(queryOf("x".repeat(DEFAULT_SEARCH_MAX_LENGTH)))).not.toBeNull();
  });

  test("refuses text past either limit as a bad request, and takes limits the config raises", async () => {
    const index = await build();
    for (const text of [words(DEFAULT_SEARCH_MAX_TERMS + 1), "x".repeat(DEFAULT_SEARCH_MAX_LENGTH + 1)]) {
      expect(() => index.join(queryOf(text))).toThrow("base.error.invalidArgument");
      try {
        index.join(queryOf(text));
      } catch (error) {
        expect((error as { statusCode?: number }).statusCode).toBe(400);
      }
    }
    const raised = new SearchIndex(owner as never, {
      enabled: true,
      tokenizer: DEFAULT_TOKENIZER,
      maxTerms: 64,
      maxLength: 4000,
    });
    expect(raised.join(queryOf(words(64)))).not.toBeNull();
    expect(() => raised.join(queryOf(words(65)))).toThrow("base.error.invalidArgument");
  });
});

describe("SearchIndex mirror", () => {
  test("fills every role column from the document", async () => {
    await build();
    insert("a1", {
      headline: "Kenny Park",
      summary: "a short bio",
      keywords: ["alpha", "beta"],
      cover: "111111111111111111111111",
      orgId: "222222222222222222222222",
      histories: [{ action: "signed", count: 1 }],
    });

    const row = mirror("a1");
    expect(row?.title).toBe("Kenny Park");
    expect(row?.desc).toBe("a short bio");
    expect(row?.tag).toBe("alpha beta signed");
    expect(row?.thumb).toBe("111111111111111111111111");
    expect(row?.filter).toBe("orgId_222222222222222222222222");
  });

  test("mirrors an array leaf inside an array of objects", async () => {
    await build();
    insert("a1", {
      headline: "Kenny Park",
      histories: [
        { action: "signed", labels: ["alpha", "beta"], count: 1 },
        { action: "left", labels: ["gamma"], count: 2 },
      ],
    });

    expect(mirror("a1")?.tag).toBe("signed left alpha beta gamma");
    expect(matchIds('"gamma"')).toEqual(["a1"]);
  });

  test("folds punctuation in a filter value so the pair stays one token", async () => {
    await build();
    insert("a1", { headline: "Kenny", orgId: "acme.corp/west" });

    expect(mirror("a1")?.filter).toBe("orgId_acme_corp_west");
    expect(matchIds('"orgId_acme_corp_west"')).toEqual(["a1"]);
  });

  test("never mirrors a secret field", async () => {
    await build();
    insert("a1", { headline: "Kenny" });
    db.query(`UPDATE "${TABLE}" SET "_doc" = json_set("_doc", '$.secretToken', 'topsecret') WHERE "id" = ?`).run("a1");

    expect(JSON.stringify(mirror("a1"))).not.toContain("topsecret");
  });

  test("reindexes an atomic query write that fires no document hook", async () => {
    await build();
    insert("a1", { headline: "Kenny Park" });
    expect(matchIds('"Kenny"')).toEqual(["a1"]);

    db.query(`UPDATE "${TABLE}" SET "_doc" = json_set("_doc", '$.headline', 'Renamed Person') WHERE "id" = ?`).run(
      "a1",
    );

    expect(matchIds('"Kenny"')).toEqual([]);
    expect(matchIds('"Renamed"')).toEqual(["a1"]);
  });

  test("drops the row on soft delete and on hard delete", async () => {
    await build();
    insert("a1", { headline: "Kenny" });
    insert("a2", { headline: "Kenny" });

    db.query(`UPDATE "${TABLE}" SET "removedAt" = 999 WHERE "id" = ?`).run("a1");
    db.query(`DELETE FROM "${TABLE}" WHERE "id" = ?`).run("a2");

    expect(mirror("a1")).toBeUndefined();
    expect(mirror("a2")).toBeUndefined();
    expect(matchIds('"Kenny"')).toEqual([]);
  });

  test("re-indexes a revived row even when no indexed value changed", async () => {
    await build();
    insert("a1", { headline: "Kenny" });
    db.query(`UPDATE "${TABLE}" SET "removedAt" = 999 WHERE "id" = ?`).run("a1");
    expect(mirror("a1")).toBeUndefined();

    db.query(`UPDATE "${TABLE}" SET "removedAt" = NULL WHERE "id" = ?`).run("a1");

    expect(mirror("a1")?.title).toBe("Kenny");
  });

  test("skips the mirror write when no indexed value changed", async () => {
    await build();
    const sql = db
      .query(`SELECT "sql" FROM "sqlite_master" WHERE "type" = 'trigger' AND "name" = ?`)
      .get(`${TABLE}_search_au`) as { sql: string };

    expect(sql.sql).toContain("IS NOT");
    expect(sql.sql).toContain('OLD."removedAt" IS NOT NULL');
  });

  test("keeps the fts index consistent through the whole cycle", async () => {
    await build();
    insert("a1", { headline: "Kenny Park", keywords: ["alpha"] });
    db.query(`UPDATE "${TABLE}" SET "_doc" = json_set("_doc", '$.headline', 'Other') WHERE "id" = ?`).run("a1");
    db.query(`UPDATE "${TABLE}" SET "removedAt" = 5 WHERE "id" = ?`).run("a1");

    expect(() => db.run(`INSERT INTO "search_fts"("search_fts") VALUES('integrity-check')`)).not.toThrow();
  });
});

describe("SearchIndex reconcile", () => {
  test("backfills rows written before the triggers existed", async () => {
    insert("a1", { headline: "Kenny Park" });
    insert("a2", { headline: "Other Person" });

    await build();

    expect(mirror("a1")?.title).toBe("Kenny Park");
    expect(matchIds('"Other"')).toEqual(["a2"]);
  });

  test("skips a soft-deleted row during backfill", async () => {
    insert("a1", { headline: "Kenny" });
    db.query(`UPDATE "${TABLE}" SET "removedAt" = 1 WHERE "id" = ?`).run("a1");

    await build();

    expect(mirror("a1")).toBeUndefined();
  });

  test("does not reconcile twice for an unchanged descriptor", async () => {
    insert("a1", { headline: "Kenny" });
    await build();
    db.run(`DELETE FROM "search_doc"`);

    await build();

    expect(mirror("a1")).toBeUndefined();
  });

  test("widens a mirror created before a column existed, and re-reads every ref", async () => {
    // A mirror from a release without `thumb`: `rebuild` would read the missing column and fail the boot.
    db.run(
      `CREATE TABLE "search_doc" ("fid" INTEGER PRIMARY KEY AUTOINCREMENT, "ref" TEXT NOT NULL,
        "refId" TEXT NOT NULL, "title" TEXT NOT NULL DEFAULT '', "desc" TEXT NOT NULL DEFAULT '',
        "tag" TEXT NOT NULL DEFAULT '', "filter" TEXT NOT NULL DEFAULT '', UNIQUE("ref", "refId"))`,
    );
    db.run(
      `CREATE VIRTUAL TABLE "search_fts" USING fts5("title", "desc", "tag", "filter",
        content='search_doc', content_rowid='fid', tokenize='${DEFAULT_TOKENIZER}')`,
    );
    await owner.setMeta("search:schema", "hash-from-an-older-build");
    await owner.setMeta(`search:ref:${TABLE}`, "hash-from-an-older-build");
    insert("a1", { headline: "Kenny", cover: "111111111111111111111111" });

    await build();

    expect(mirror("a1")?.thumb).toBe("111111111111111111111111");
  });

  test("renews the claim after every step of a backfill", async () => {
    const index = await build();
    await index.suspend(searchTestDatabase as never);
    for (let idx = 0; idx < 5001; idx += 1) insert(`b${String(idx).padStart(5, "0")}`, { headline: "bulk row" });
    let renewals = 0;

    const completed = await index.reconcileRef(
      TABLE,
      { title: `json_extract(NEW."_doc", '$.headline')`, desc: `''`, tag: `''`, thumb: `''`, filter: `''` } as never,
      async () => {
        renewals += 1;
        return true;
      },
    );

    expect(renewals).toBeGreaterThan(1);
    expect(completed).toBe(true);
    expect((db.query(`SELECT count(*) AS n FROM "search_doc"`).get() as { n: number }).n).toBe(5001);
  });

  test("takes out the rows that no longer belong, wherever their ids lie, and keeps the others in place", async () => {
    const index = await build();
    for (let idx = 0; idx < 5001; idx += 1) insert(`b${String(idx).padStart(5, "0")}`, { headline: "bulk row" });
    const placeOf = (id: string) => (mirror(id) as unknown as { fid: number } | undefined)?.fid;
    const [first, last] = [placeOf("b00000"), placeOf("b05000")];
    await index.suspend(searchTestDatabase as never);
    db.run(`DELETE FROM "${TABLE}" WHERE "id" = 'b00007'`);
    db.run(`UPDATE "${TABLE}" SET "removedAt" = 1 WHERE "id" = 'b05000'`);
    for (const id of ["a1", "b00002x", "z1"])
      db.query(`INSERT INTO "search_doc"("ref", "refId", "title") VALUES (?, ?, 'ghost row')`).run(TABLE, id);
    db.run(`INSERT INTO "search_doc"("ref", "refId", "title") VALUES ('another', 'z1', 'ghost row')`);

    await index.resume(searchTestConstant as never, searchTestDatabase as never);

    expect(first).toBeDefined();
    expect(placeOf("b00000")).toBe(first);
    expect(last).toBeDefined();
    for (const id of ["a1", "b00002x", "z1", "b00007", "b05000"]) expect(mirror(id)).toBeUndefined();
    const kept = db.query(`SELECT "ref", count(*) AS "n" FROM "search_doc" GROUP BY "ref" ORDER BY "ref"`).all();
    expect(kept).toEqual([
      { ref: "another", n: 1 },
      { ref: TABLE, n: 4999 },
    ]);
    db.run(`INSERT INTO "search_fts"("search_fts", rank) VALUES('integrity-check', 1)`);
  });

  test("writes no row again that reads as before", async () => {
    const index = await build();
    for (const id of ["a1", "a2", "a3"]) insert(id, { headline: `Kenny ${id}` });
    await index.suspend(searchTestDatabase as never);
    insert("a4", { headline: "Imported" });
    db.query(`UPDATE "${TABLE}" SET "_doc" = json_set("_doc", '$.headline', 'Changed') WHERE "id" = 'a2'`).run();
    db.run(`CREATE TABLE "written" ("refId" TEXT)`);
    for (const event of ["INSERT", "UPDATE"])
      db.run(
        `CREATE TRIGGER "seen_${event}" AFTER ${event} ON "search_doc" BEGIN INSERT INTO "written" VALUES (NEW."refId"); END`,
      );

    await index.resume(searchTestConstant as never, searchTestDatabase as never);

    expect(db.query(`SELECT "refId" FROM "written" ORDER BY "refId"`).values().flat()).toEqual(["a2", "a4"]);
    expect([mirror("a1")?.title, mirror("a2")?.title, mirror("a4")?.title]).toEqual([
      "Kenny a1",
      "Changed",
      "Imported",
    ]);
    expect(matchIds('"changed"')).toEqual(["a2"]);
  });

  test("reads a list of objects as the triggers do, whatever is in it, and once per row", async () => {
    await build();
    const lists: unknown[] = [
      [{ action: "one", labels: ["a", "b"] }, { labels: [] }, { labels: null }, { labels: "bare" }],
      [{ labels: [["in"], "out"], deep: { labels: ["deeper"], action: "below" } }],
      [{ labels: { key: "under", more: { key: "far" } }, "x.labels": ["no"], 'y."labels': ["no"], "z labels": ["no"] }],
      ["bare", ["nested"]],
      { labels: ["of no list"] },
      null,
      Array.from({ length: 3000 }, (_, idx) => ({ action: `a${idx}`, labels: [`l${idx}`] })),
    ];
    lists.forEach((histories, idx) => {
      insert(`a${idx}`, { headline: "Kenny", histories: histories as DocInput["histories"] });
    });
    const tags = () => lists.map((_, idx) => mirror(`a${idx}`)?.tag);
    const byTriggers = tags();
    expect(byTriggers.slice(0, 3)).toEqual(["one a b bare", "below out deeper", "under"]);
    db.run(`DELETE FROM "search_doc"`);
    await owner.deleteMeta(`search:ref:${TABLE}`);

    const from = performance.now();
    await build();

    expect(performance.now() - from).toBeLessThan(1500);
    expect(tags()).toEqual(byTriggers);
  });

  test("writes long texts a few rows at a time", async () => {
    const index = await build();
    await index.suspend(searchTestDatabase as never);
    for (let idx = 0; idx < 60; idx += 1)
      insert(`c${String(idx).padStart(2, "0")}`, { headline: `row ${idx}`, summary: `long${idx} `.repeat(12_000) });
    const written: number[] = [];
    db.run(`CREATE TABLE "written" ("refId" TEXT)`);
    db.run(`CREATE TRIGGER "seen" AFTER INSERT ON "search_doc" BEGIN INSERT INTO "written" VALUES (NEW."refId"); END`);
    const client = owner.getConnection();
    const execute = client.execute.bind(client);
    client.execute = async (sql: string, params?: unknown[] | Record<string, unknown>) => {
      const result = await execute(sql, params);
      const rows = (db.query(`SELECT count(*) AS "n" FROM "written"`).get() as { n: number }).n;
      if (sql.startsWith('INSERT INTO "search_doc"')) written.push(rows);
      return result;
    };

    expect(await index.resume(searchTestConstant as never, searchTestDatabase as never)).toBe(true);

    expect(written.at(-1)).toBe(60);
    expect(written[0]).toBeLessThanOrEqual(3);
    expect(Math.max(...written.map((rows, idx) => rows - (written[idx - 1] ?? 0)))).toBeLessThan(50);
    expect(matchIds('"long7"')).toEqual(["c07"]);
  });

  describe("on the file of an earlier release, whose index lacks a column,", () => {
    const ids = ["a1", "a2", "a3", "a4"];
    const sent = () => {
      const client = owner.getConnection();
      const execute = client.execute.bind(client);
      const statements: string[] = [];
      client.execute = async (sql: string, params?: unknown[] | Record<string, unknown>) => {
        statements.push(sql);
        return await execute(sql, params);
      };
      return statements;
    };

    beforeEach(async () => {
      db.run(
        `CREATE TABLE "search_doc" ("fid" INTEGER PRIMARY KEY AUTOINCREMENT, "ref" TEXT NOT NULL,
          "refId" TEXT NOT NULL, "title" TEXT NOT NULL DEFAULT '', "desc" TEXT NOT NULL DEFAULT '',
          "tag" TEXT NOT NULL DEFAULT '', "thumb" TEXT NOT NULL DEFAULT '', "filter" TEXT NOT NULL DEFAULT '', UNIQUE("ref", "refId"))`,
      );
      db.run(
        `CREATE VIRTUAL TABLE "search_fts" USING fts5("title", "desc", "tag", "filter",
          content='search_doc', content_rowid='fid', tokenize='${DEFAULT_TOKENIZER}')`,
      );
      const put = `INSERT INTO "search_fts"(rowid, "title", "desc", "tag", "filter") VALUES(new."fid", new."title", new."desc", new."tag", new."filter")`;
      const take = `INSERT INTO "search_fts"("search_fts", rowid, "title", "desc", "tag", "filter") VALUES('delete', old."fid", old."title", old."desc", old."tag", old."filter")`;
      db.run(`CREATE TRIGGER "search_doc_ai" AFTER INSERT ON "search_doc" BEGIN ${put}; END`);
      db.run(`CREATE TRIGGER "search_doc_ad" AFTER DELETE ON "search_doc" BEGIN ${take}; END`);
      db.run(`CREATE TRIGGER "search_doc_au" AFTER UPDATE ON "search_doc" BEGIN ${take}; ${put}; END`);
      for (const id of ids) hold(TABLE, id, `Kenny ${id}`);
      await owner.setMeta("search:schema", "hash-from-an-older-build");
      await owner.setMeta(`search:ref:${TABLE}`, "hash-from-an-older-build");
    });
    //* So long that the new index is not written within the start.
    const summary = Array.from({ length: 12_000 }, (_, idx) => `word${idx}`).join(" ");
    const hold = (ref: string, id: string, headline: string) => {
      if (ref === TABLE) insert(id, { headline, summary });
      db.query(`INSERT INTO "search_doc"("ref", "refId", "title", "desc") VALUES (?, ?, ?, ?)`).run(
        ref,
        id,
        headline,
        summary,
      );
    };
    const tables = () =>
      (
        db.query(`SELECT "name" FROM "sqlite_master" WHERE "name" IN ('search_fts', 'search_fts_next')`).all() as {
          name: string;
        }[]
      )
        .map(({ name }) => name)
        .sort();
    const columnsOf = (table: string) =>
      (db.query(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map(({ name }) => name);
    const checked = () => {
      db.run(`INSERT INTO "search_fts"("search_fts", rank) VALUES('integrity-check', 1)`);
      return matchIds('"kenny"').sort();
    };

    test("keeps that index whole until the new one is, and never writes one in one statement", async () => {
      const statements = sent();
      const index = await build();
      expect(tables()).toEqual(["search_fts", "search_fts_next"]);
      expect(columnsOf("search_fts")).not.toContain("scope");
      expect(checked()).toEqual(ids);

      insert("a5", { headline: "Kenny a5" });
      db.query(`UPDATE "${TABLE}" SET "_doc" = json_set("_doc", '$.headline', 'Changed') WHERE "id" = 'a1'`).run();
      db.run(`DELETE FROM "${TABLE}" WHERE "id" = 'a2'`);
      const now = ["a3", "a4", "a5"];
      expect([checked(), matchIds('"changed"')]).toEqual([now, ["a1"]]);

      await index.retryPending();
      expect(tables()).toEqual(["search_fts"]);
      expect(columnsOf("search_fts")).toContain("scope");
      expect([checked(), matchIds('"changed"')]).toEqual([now, ["a1"]]);
      expect(statements.filter((sql) => sql.includes("'rebuild'"))).toEqual([]);

      insert("a6", { headline: "Kenny a6" });
      db.run(`DELETE FROM "${TABLE}" WHERE "id" = 'a3'`);
      expect(checked()).toEqual(["a4", "a5", "a6"]);
    });

    test("goes on beside it by itself once no ref was asked for in a while", async () => {
      const index = await build();
      expect(tables()).toHaveLength(2);
      while (tables().length > 1) await Bun.sleep(20);
      expect(checked()).toEqual(ids);
      await index.close();
    });

    test("takes what is written before a row is in the new index", async () => {
      const index = new SearchIndex(owner as never, { enabled: true, tokenizer: DEFAULT_TOKENIZER });
      await index.ensureSchema();
      db.run(`UPDATE "search_doc" SET "title" = 'Kenny again' WHERE "refId" = 'a1'`);
      db.run(`DELETE FROM "search_doc" WHERE "refId" = 'a2'`);
      expect([checked(), matchIds('"again"')]).toEqual([["a1", "a3", "a4"], ["a1"]]);

      await index.ensureRef(searchTestConstant as never, searchTestDatabase as never);
      await index.retryPending();
      expect(checked()).toEqual(ids);
      expect(matchIds('"again"')).toEqual([]);
    });

    test("holds a row that reads as before, and is taken for whole by the next start", async () => {
      const index = new SearchIndex(owner as never, { enabled: true, tokenizer: DEFAULT_TOKENIZER });
      await index.ensureSchema();
      db.run(`UPDATE "search_doc" SET "scope" = '${TABLE}x' WHERE "refId" IN ('a1', 'a3')`);
      await index.ensureRef(searchTestConstant as never, searchTestDatabase as never);
      await index.retryPending();
      expect(checked()).toEqual(ids);

      const statements = sent();
      await build();
      expect(statements.filter((sql) => /rebuild|^INSERT INTO "search_|^DROP|^DELETE/.test(sql))).toEqual([]);
      expect(checked()).toEqual(ids);
    });

    test("holds the rows of a model the app no longer has", async () => {
      hold("gone", "g1", "Kenny of old");
      hold("gone", "g2", "Kenny of old");
      const index = await build();
      await index.retryPending();
      expect(tables()).toEqual(["search_fts"]);
      expect(checked()).toEqual(ids);
      const found = db.query(`SELECT count(*) AS "count" FROM "search_fts" WHERE "search_fts" MATCH 'old'`).get();
      expect(found).toEqual({ count: 2 });
    });

    test("leaves that index whole where the update is taken back, and goes on when it comes again", async () => {
      const index = new SearchIndex(owner as never, { enabled: true, tokenizer: DEFAULT_TOKENIZER });
      await index.ensureSchema();
      db.run(`UPDATE "search_doc" SET "scope" = '${TABLE}x' WHERE "refId" = 'a1'`);
      await index.close();
      const held = () =>
        (db.query(`SELECT count(*) AS "count" FROM "search_fts_next_docsize"`).get() as { count: number }).count;
      expect([checked(), held()]).toEqual([ids, 1]);
      expect(owner.getMeta("search:schema")).toBe("hash-from-an-older-build");

      hold(TABLE, "a5", "Kenny a5");
      db.run(`DELETE FROM "search_doc" WHERE "refId" = 'a2'`);
      expect(checked()).toEqual(["a1", "a3", "a4", "a5"]);

      const statements = sent();
      const next = await build();
      expect(statements.filter((sql) => sql.startsWith("DROP TABLE") || sql.startsWith("CREATE VIRTUAL"))).toEqual([]);
      await next.retryPending();
      expect([tables(), checked()]).toEqual([["search_fts"], [...ids, "a5"]]);
    });

    describe("on a disk with little room", () => {
      const mb = 1024 ** 2;
      let warned: string[];
      let warn: ReturnType<typeof spyOn<Logger, "warn">>;
      const onDisk = (disk: SearchIndexFile["disk"]) => {
        const searchFile: SearchIndexFile = {
          disk,
          patiently: async (_, run) => await run(),
          renameTable: async (from, to) => {
            await owner.getConnection().execute(`ALTER TABLE "${from}" RENAME TO "${to}"`);
          },
        };
        Object.assign(owner, { searchFile });
      };
      const roomFor = (free: number, held = 0, spare = 0) => onDisk(() => ({ free, held, spare }));
      beforeEach(() => {
        warned = [];
        warn = spyOn(Logger.prototype, "warn").mockImplementation((text: string) => void warned.push(text));
      });
      afterEach(() => {
        warn.mockRestore();
      });
      const scopeOf = (id: string) =>
        (db.query(`SELECT "scope" FROM "search_doc" WHERE "refId" = ?`).get(id) as { scope: string }).scope;

      test("goes on with the index in place and says why, until a start finds room", async () => {
        roomFor(32 * mb);
        const index = await build();
        expect(warned).toEqual([
          expect.stringMatching(/needs up to 1 MB .+ leaves 32 MB for everything else, .+ has 32 MB free/),
        ]);
        expect([tables(), scopeOf("a1")]).toEqual([["search_fts"], `${TABLE}x`]);
        insert("a5", { headline: "Kenny a5" });
        db.run(`DELETE FROM "${TABLE}" WHERE "id" = 'a1'`);
        expect(checked()).toEqual(["a2", "a3", "a4", "a5"]);
        await index.close();
        expect(owner.getMeta("search:schema")).toBe("hash-from-an-older-build");

        roomFor(1000 * mb, 40_000 * mb);
        await (await build()).close();
        expect(warned.at(-1)).toMatch(/leaves 2000 MB for everything else, .+ has 1000 MB free/);
        expect(tables()).toEqual(["search_fts"]);

        roomFor(34 * mb);
        const next = await build();
        expect(tables()).toHaveLength(2);
        await next.retryPending();
        expect([tables(), checked()]).toEqual([["search_fts"], ["a2", "a3", "a4", "a5"]]);
        expect(columnsOf("search_fts")).toContain("scope");
        expect(warned).toHaveLength(2);
      });

      test("takes the room inside the file for the new index, and never for what else the disk needs", async () => {
        roomFor(31 * mb, 0, 1000 * mb);
        await (await build()).close();
        expect(warned).toEqual([expect.stringMatching(/has 31 MB free and the file 1000 MB of its own/)]);
        expect(tables()).toEqual(["search_fts"]);

        roomFor(32 * mb, 0, 1 * mb);
        const index = await build();
        expect(tables()).toHaveLength(2);
        await index.close();
      });

      test("gives the new index up when the disk runs short on the way", async () => {
        roomFor(1000 * mb);
        const index = new SearchIndex(owner as never, { enabled: true, tokenizer: DEFAULT_TOKENIZER });
        await index.ensureSchema();
        expect(tables()).toHaveLength(2);
        roomFor(15 * mb);
        await index.ensureRef(searchTestConstant as never, searchTestDatabase as never);
        expect(warned).toEqual([expect.stringContaining("The disk is nearly full")]);
        await index.retryPending();
        expect([tables(), checked()]).toEqual([["search_fts"], ids]);
        insert("a5", { headline: "Kenny a5" });
        expect(checked()).toEqual([...ids, "a5"]);
        await index.close();
      });

      test.each([
        ["the start", '"ref" = ?'],
        ["the last step", "BETWEEN"],
      ])("gives the new index up when %s finds a disk full that does not tell", async (_, refused) => {
        hold("gone", "g1", "Kenny of old");
        onDisk(() => null);
        const index = new SearchIndex(owner as never, { enabled: true, tokenizer: DEFAULT_TOKENIZER });
        await index.ensureSchema();
        const client = owner.getConnection();
        const execute = client.execute.bind(client);
        client.execute = async (sql: string, params?: unknown[] | Record<string, unknown>) => {
          if (sql.startsWith(`INSERT INTO "search_fts_next"`) && sql.includes(refused))
            throw Object.assign(new Error("database or disk is full"), { code: "SQLITE_FULL" });
          return await execute(sql, params);
        };
        expect(await index.ensureRef(searchTestConstant as never, searchTestDatabase as never)).toBe(true);
        await index.retryPending();
        expect(tables()).toEqual(["search_fts"]);
        expect(warned.at(-1)).toContain("The disk is nearly full");
        expect(checked()).toEqual(ids);
        await index.close();
      });
    });

    test("is written by the start itself where it is short", async () => {
      db.run(`UPDATE "search_doc" SET "desc" = ''`);
      db.run(`UPDATE "${TABLE}" SET "_doc" = json_remove("_doc", '$.summary')`);
      await build();
      expect(tables()).toEqual(["search_fts"]);
      expect(columnsOf("search_fts")).toContain("scope");
      expect(checked()).toEqual(ids);
    });

    test("gives up its new index where another release put the same one in place", async () => {
      const index = await build();
      await index.close();
      const statements = db.query(`SELECT "sql" FROM "sqlite_master" WHERE "name" = 'search_fts_next'`).get() as {
        sql: string;
      };
      for (const name of ["search_doc_ai", "search_doc_ad", "search_doc_au"]) db.run(`DROP TRIGGER "${name}"`);
      db.run(`DROP TABLE "search_fts"`);
      db.run(statements.sql.replace("search_fts_next", "search_fts"));
      db.run(`INSERT INTO "search_fts"("search_fts") VALUES('rebuild')`);
      await owner.setMeta("search:schema", owner.getMeta("search:next")?.split(":")[0] ?? "");

      const next = await build();
      expect(tables()).toEqual(["search_fts"]);
      expect(owner.getMeta("search:next")).toBeUndefined();
      insert("a5", { headline: "Kenny a5" });
      expect(checked()).toEqual([...ids, "a5"]);
      await next.close();
    });
  });

  describe("on a table whose index leads with `removedAt`, which most rows have,", () => {
    const rows = 3000;
    beforeEach(async () => {
      db.run(`CREATE INDEX "${TABLE}_status" ON "${TABLE}" ("removedAt", "createdAt")`);
      const add = db.query(
        `INSERT INTO "${TABLE}" ("id","createdAt","updatedAt","removedAt","_doc") VALUES (?, 1, 1, ?, '{"headline":"Kenny"}')`,
      );
      db.transaction(() => {
        for (let idx = 0; idx < rows; idx += 1) add.run(`r${String(idx).padStart(6, "0")}`, idx % 5 ? idx : null);
      })();
      db.run("ANALYZE");
      db.run(`UPDATE "sqlite_stat1" SET "stat" = '3000 2 1' WHERE "idx" = '${TABLE}_status'`);
      db.run("ANALYZE sqlite_schema");
    });

    test("reads the live rows by their ids, a stretch at a time", async () => {
      const plans: string[] = [];
      const plan = (sql: string, params: unknown[]) => {
        const steps = db.query(`EXPLAIN QUERY PLAN ${sql}`).all(...(params as string[])) as { detail: string }[];
        plans.push(steps.map(({ detail }) => detail).join("\n"));
      };
      const client = owner.getConnection();
      const [execute, prepare] = [client.execute.bind(client), client.prepare.bind(client)];
      client.execute = async (sql: string, params?: unknown[] | Record<string, unknown>) => {
        if (Array.isArray(params) && sql.includes("SELECT")) plan(sql, params);
        return await execute(sql, params);
      };
      client.prepare = (sql: string) => {
        if (sql.startsWith('SELECT "id",')) plan(sql, [""]);
        return prepare(sql);
      };

      await build();

      const byId = `sqlite_autoindex_${TABLE}_1`;
      expect(plans.filter((steps) => steps.includes(`${byId} (id>?)`)).length).toBeGreaterThan(1);
      expect(plans.filter((steps) => steps.includes(`${byId} (id>? AND id<?)`)).length).toBeGreaterThan(1);
      expect(plans.filter((steps) => /_status|TEMP B-TREE/.test(steps))).toEqual([]);
      expect(matchIds('"kenny"').length).toBe(rows / 5);
    });
  });

  describe("behind a start that has no more time for it", () => {
    const fill = (rows: number) => {
      const summary = Array.from({ length: 20_000 }, (_, idx) => `word${idx}`).join(" ");
      for (let idx = 0; idx < rows; idx += 1)
        insert(`d${String(idx).padStart(3, "0")}`, { headline: "Kenny", summary });
    };
    const starting = async () => {
      const index = new SearchIndex(owner as never, { enabled: true, tokenizer: DEFAULT_TOKENIZER, startWaitMs: 1 });
      await index.ensureSchema();
      return index;
    };
    const isScoped = (index: SearchIndex) => {
      const query = { ref: TABLE, text: "kenny", prefix: false, columns: undefined, weights: DEFAULT_SEARCH_WEIGHTS };
      return !!index.join(query)?.params.some((param) => String(param).includes("scope :"));
    };
    const isHeld = () => owner.getMeta(`search:lock:${TABLE}`) !== undefined;
    const isWhole = () => !!owner.getMeta(`search:ref:${TABLE}`);

    test("goes on, and is read by scope only once it is whole", async () => {
      fill(40);
      const index = await starting();

      expect(await index.ensureRef(searchTestConstant as never, searchTestDatabase as never)).toBe(false);
      expect([isWhole(), isScoped(index)]).toEqual([false, false]);
      expect(matchIds('"kenny"').length).toBeLessThan(40);

      while (isHeld()) await Bun.sleep(5);
      expect([isWhole(), isScoped(index)]).toEqual([true, true]);
      expect(matchIds('"kenny"').length).toBe(40);
      expect(await index.ensureRef(searchTestConstant as never, searchTestDatabase as never)).toBe(true);
    });

    test("ends with the server after its step, and the next start goes on with it", async () => {
      fill(40);
      const index = await starting();
      expect(await index.ensureRef(searchTestConstant as never, searchTestDatabase as never)).toBe(false);

      await index.close();
      const written = matchIds('"kenny"').length;
      expect(written).toBeGreaterThan(0);
      expect(written).toBeLessThan(40);
      expect([isWhole(), isHeld(), isScoped(index)]).toEqual([false, false, false]);

      const next = await build();
      expect([isWhole(), isScoped(next)]).toEqual([true, true]);
      expect(matchIds('"kenny"').length).toBe(40);
    });

    /** Every write is refused while `isLocked`, as when another process holds the file for longer than one waits. */
    const lockable = () => {
      const client = owner.getConnection();
      const [execute, prepare] = [client.execute.bind(client), client.prepare.bind(client)];
      const lock = { isLocked: false, refused: 0 };
      const checked = (sql: string) => {
        if (!lock.isLocked || /^\s*(SELECT|PRAGMA)/.test(sql)) return;
        lock.refused += 1;
        throw new Error("database is locked");
      };
      client.execute = async (sql: string, params?: unknown[] | Record<string, unknown>) => {
        checked(sql);
        return await execute(sql, params);
      };
      client.prepare = (sql: string) => {
        checked(sql);
        return prepare(sql);
      };
      return lock;
    };

    test("goes on with its own claim after a lock at which it could not give that back", async () => {
      fill(40);
      const index = await starting();
      const lock = lockable();
      expect(await index.ensureRef(searchTestConstant as never, searchTestDatabase as never)).toBe(false);
      lock.isLocked = true;
      while (lock.refused < 2) await Bun.sleep(5);
      await Bun.sleep(20);
      lock.isLocked = false;
      expect([isWhole(), isHeld()]).toEqual([false, true]);

      expect(await index.retryPending()).toBe(0);
      expect([isWhole(), isHeld(), isScoped(index)]).toEqual([true, false, true]);
      expect(matchIds('"kenny"').length).toBe(40);
      await index.close();
    });

    test("ends with the server at a lock too, and leaves its claim to run out", async () => {
      fill(40);
      const index = await starting();
      const lock = lockable();
      expect(await index.ensureRef(searchTestConstant as never, searchTestDatabase as never)).toBe(false);
      lock.isLocked = true;
      await index.close();
      expect([isWhole(), isHeld()]).toEqual([false, true]);
    });

    describe("and beside a server of 4.0.0 that starts and puts its own index there", () => {
      const earlierIndex = () => {
        for (const name of ["search_doc_ai", "search_doc_ad", "search_doc_au"]) db.run(`DROP TRIGGER "${name}"`);
        db.run(`DROP TABLE "search_fts"`);
        db.run(
          `CREATE VIRTUAL TABLE "search_fts" USING fts5("title", "desc", "tag", "filter",
            content='search_doc', content_rowid='fid', tokenize='${DEFAULT_TOKENIZER}')`,
        );
        const put = `INSERT INTO "search_fts"(rowid, "title", "desc", "tag", "filter") VALUES(new."fid", new."title", new."desc", new."tag", new."filter")`;
        const take = `INSERT INTO "search_fts"("search_fts", rowid, "title", "desc", "tag", "filter") VALUES('delete', old."fid", old."title", old."desc", old."tag", old."filter")`;
        db.run(`CREATE TRIGGER "search_doc_ai" AFTER INSERT ON "search_doc" BEGIN ${put}; END`);
        db.run(`CREATE TRIGGER "search_doc_ad" AFTER DELETE ON "search_doc" BEGIN ${take}; END`);
        db.run(`CREATE TRIGGER "search_doc_au" AFTER UPDATE ON "search_doc" BEGIN ${take}; ${put}; END`);
        db.run(`INSERT INTO "search_fts"("search_fts") VALUES('rebuild')`);
        db.run(`UPDATE "_akan_meta" SET "value" = 'hash of 4.0.0' WHERE "key" = 'search:schema'`);
      };
      const checked = () => {
        db.run(`INSERT INTO "search_fts"("search_fts", rank) VALUES('integrity-check', 1)`);
        return matchIds('"kenny"').length;
      };

      test("leaves that one to its triggers, and has the next start put its own back", async () => {
        fill(40);
        const index = await starting();
        expect(await index.ensureRef(searchTestConstant as never, searchTestDatabase as never)).toBe(false);
        earlierIndex();
        while (isHeld()) await Bun.sleep(5);
        expect([checked(), isScoped(index)]).toEqual([40, false]);
        await index.close();

        const next = await build();
        expect([checked(), isScoped(next)]).toEqual([40, false]);
        await next.retryPending();
        expect([checked(), isScoped(next)]).toEqual([40, true]);
      });

      test("does not fail the start", async () => {
        fill(3);
        const index = new SearchIndex(owner as never, { enabled: true, tokenizer: DEFAULT_TOKENIZER });
        await index.ensureSchema();
        const client = owner.getConnection();
        const execute = client.execute.bind(client);
        client.execute = async (sql: string, params?: unknown[] | Record<string, unknown>) => {
          if (sql.startsWith('INSERT INTO "search_doc"')) {
            client.execute = execute;
            earlierIndex();
          }
          return await execute(sql, params);
        };

        expect(await index.ensureRef(searchTestConstant as never, searchTestDatabase as never)).toBe(true);
        expect([checked(), isScoped(index)]).toEqual([3, false]);
      });
    });
  });

  test("stops the backfill when the claim is taken over mid-flight", async () => {
    const index = await build();
    await index.suspend(searchTestDatabase as never);
    for (let idx = 0; idx < 5001; idx += 1) insert(`b${String(idx).padStart(5, "0")}`, { headline: "bulk row" });

    const completed = await index.reconcileRef(
      TABLE,
      { title: `json_extract(NEW."_doc", '$.headline')`, desc: `''`, tag: `''`, thumb: `''`, filter: `''` } as never,
      async () => false,
    );

    // Two rebuilds at once would write every row twice.
    expect(completed).toBe(false);
  });

  test("gives up the ref when another process takes the claim during a chunk", async () => {
    const index = await build();
    await index.suspend(searchTestDatabase as never);
    for (let idx = 0; idx < 5001; idx += 1) insert(`b${String(idx).padStart(5, "0")}`, { headline: "bulk row" });
    // Offset so the stolen token can never land on the same millisecond as the claim it is replacing.
    const stolen = String(Date.now() + 1000);
    const client = owner.getConnection();
    const execute = client.execute.bind(client);
    let stole = false;
    client.execute = async (sql: string, params?: unknown[] | Record<string, unknown>) => {
      const result = await execute(sql, params);
      // Only the backfill statement: the trigger DDL embeds the same INSERT and would steal the claim too early.
      if (!stole && sql.includes(`FROM "${TABLE}" AS NEW`)) {
        stole = true;
        await owner.setMeta(`search:lock:${TABLE}`, stolen);
      }
      return result;
    };

    const current = await index.ensureRef(searchTestConstant as never, searchTestDatabase as never);

    expect(current).toBe(false);
    expect(owner.getMeta(`search:ref:${TABLE}`)).toBe("");
    expect(owner.getMeta(`search:lock:${TABLE}`)).toBe(stolen);
  });

  test("does not replace a ref's triggers when its descriptor is unchanged", async () => {
    await build();
    const client = owner.getConnection();
    const execute = client.execute.bind(client);
    const drops: string[] = [];
    client.execute = async (sql: string, params?: unknown[] | Record<string, unknown>) => {
      if (sql.startsWith("DROP TRIGGER")) drops.push(sql);
      return await execute(sql, params);
    };

    const second = new SearchIndex(owner as never, { enabled: true, tokenizer: DEFAULT_TOKENIZER });
    await second.ensureSchema();
    await second.ensureRef(searchTestConstant as never, searchTestDatabase as never);
    client.execute = execute;

    // A write between drop and create would miss the mirror, and a matching hash never reconciles it.
    expect(drops.filter((sql) => sql.includes(`${TABLE}_search`))).toEqual([]);
  });

  test("does not replace the mirror triggers on an unchanged boot", async () => {
    await build();
    const client = owner.getConnection();
    const execute = client.execute.bind(client);
    const drops: string[] = [];
    client.execute = async (sql: string, params?: unknown[] | Record<string, unknown>) => {
      if (sql.startsWith("DROP TRIGGER")) drops.push(sql);
      return await execute(sql, params);
    };

    const second = new SearchIndex(owner as never, { enabled: true, tokenizer: DEFAULT_TOKENIZER });
    await second.ensureSchema();
    client.execute = execute;

    // Without `search_doc_au` fts5 keeps the old text: ghost hits that still pass integrity-check.
    expect(drops.filter((sql) => sql.includes("search_doc"))).toEqual([]);
  });

  test("resyncs the index when the mirror triggers do get replaced", async () => {
    await build();
    insert("a1", { headline: "alpha" });
    db.run(`DROP TRIGGER "search_doc_au"`);
    db.query(`UPDATE "${TABLE}" SET "_doc" = json_set("_doc", '$.headline', 'zulu') WHERE "id" = 'a1'`).run();
    expect(matchIds('"zulu"')).toEqual([]);
    await owner.setMeta("search:mirror", "hash-from-an-older-build");

    const second = new SearchIndex(owner as never, { enabled: true, tokenizer: DEFAULT_TOKENIZER });
    await second.ensureSchema();

    expect(matchIds('"zulu"')).toEqual(["a1"]);
    expect(matchIds('"alpha"')).toEqual([]);
  });

  test("retries a ref that another process was rebuilding", async () => {
    const index = await build();
    await index.suspend(searchTestDatabase as never);
    insert("bulk1", { headline: "Imported While Suspended" });
    await owner.setMeta(`search:lock:${TABLE}`, String(Date.now() + 1000));
    expect(await index.resume(searchTestConstant as never, searchTestDatabase as never)).toBe(false);

    db.query(`DELETE FROM "_akan_meta" WHERE "key" = ?`).run(`search:lock:${TABLE}`);

    // Nothing else would ever come back to this ref: the boot moved on and the hash still says stale.
    expect(await index.retryPending()).toBe(0);
    expect(mirror("bulk1")?.title).toBe("Imported While Suspended");
  });

  describe("beside a claim another process left or holds", () => {
    let index: SearchIndex | null = null;
    const starting = async () => {
      index = new SearchIndex(owner as never, { enabled: true, tokenizer: DEFAULT_TOKENIZER });
      await index.ensureSchema();
      return await index.ensureRef(searchTestConstant as never, searchTestDatabase as never);
    };
    const claimed = async (agoMs: number) => {
      await owner.setMeta(`search:lock:${TABLE}`, String(Date.now() - agoMs));
    };
    afterEach(async () => {
      await index?.close();
    });

    test("takes the one of a process that died half a minute ago", async () => {
      insert("a1", { headline: "Kenny" });
      await claimed(31_000);

      expect(await starting()).toBe(true);
      expect(matchIds('"kenny"')).toEqual(["a1"]);
      expect(owner.getMeta(`search:lock:${TABLE}`)).toBeUndefined();
    });

    test("leaves a fresh one, and takes it seconds after its process ceased to renew it", async () => {
      insert("a1", { headline: "Kenny" });
      await claimed(29_000);

      expect(await starting()).toBe(false);
      expect(matchIds('"kenny"')).toEqual([]);

      const from = performance.now();
      while (!matchIds('"kenny"').length && performance.now() - from < 15_000) await Bun.sleep(20);
      expect(matchIds('"kenny"')).toEqual(["a1"]);
      expect(owner.getMeta(`search:ref:${TABLE}`)).toBeTruthy();
    });

    test("does not take one that goes on being renewed, and is no longer waiting once it is closed", async () => {
      insert("a1", { headline: "Kenny" });
      await claimed(29_500);
      expect(await starting()).toBe(false);
      await claimed(0);

      await Bun.sleep(3200);
      expect(matchIds('"kenny"')).toEqual([]);
      const from = performance.now();
      await index?.close();
      expect(performance.now() - from).toBeLessThan(500);
    });

    test("an earlier release that comes back from a long statement finds its claim gone and stops", async () => {
      for (let idx = 0; idx < 30; idx += 1) insert(`a${String(idx).padStart(2, "0")}`, { headline: "Kenny" });
      await claimed(31_000);
      const token = owner.getMeta(`search:lock:${TABLE}`) as string;
      const earlier = new SearchIndex(owner as never, { enabled: true, tokenizer: DEFAULT_TOKENIZER });
      await earlier.ensureSchema();
      db.run(
        `INSERT INTO "search_doc"("ref", "refId", "title") SELECT '${TABLE}', "id", 'Kenny' FROM "${TABLE}" LIMIT 10`,
      );

      expect(await starting()).toBe(true);

      const renewed = db
        .query(`UPDATE "_akan_meta" SET "value" = '1' WHERE "key" = ? AND "value" = ? RETURNING "value"`)
        .all(`search:lock:${TABLE}`, token);
      expect(renewed).toEqual([]);
      expect(matchIds('"kenny"').length).toBe(30);
    });
  });

  test("keeps a suspended import recoverable after a crash", async () => {
    const index = await build();
    await index.suspend(searchTestDatabase as never);
    insert("bulk1", { headline: "Imported While Suspended" });

    // The process dies before `resume`: a fresh instance stands in for the restart.
    const restarted = new SearchIndex(owner as never, { enabled: true, tokenizer: DEFAULT_TOKENIZER });
    await restarted.ensureSchema();
    await restarted.ensureRef(searchTestConstant as never, searchTestDatabase as never);

    expect(mirror("bulk1")?.title).toBe("Imported While Suspended");
  });

  test("tells the caller when resume could not rebuild", async () => {
    const index = await build();
    await index.suspend(searchTestDatabase as never);
    insert("bulk1", { headline: "Imported While Suspended" });
    await owner.setMeta(`search:lock:${TABLE}`, String(Date.now()));

    // A bulk importer needs to know the mirror is still stale, not just that the call returned.
    expect(await index.resume(searchTestConstant as never, searchTestDatabase as never)).toBe(false);
    expect(mirror("bulk1")).toBeUndefined();
  });

  test("reports a completed rebuild to the caller", async () => {
    const index = await build();
    await index.suspend(searchTestDatabase as never);
    insert("bulk1", { headline: "Imported While Suspended" });

    expect(await index.resume(searchTestConstant as never, searchTestDatabase as never)).toBe(true);
    expect(mirror("bulk1")?.title).toBe("Imported While Suspended");
  });

  test("survives two concurrent ensureRef runs for one ref", async () => {
    const index = new SearchIndex(owner as never, { enabled: true, tokenizer: DEFAULT_TOKENIZER });
    await index.ensureSchema();

    // Each store starts its own `ensure()`, so one ref really does get two overlapping runs on a boot.
    await Promise.all([
      index.ensureRef(searchTestConstant as never, searchTestDatabase as never),
      index.ensureRef(searchTestConstant as never, searchTestDatabase as never),
    ]);
    insert("a1", { headline: "Kenny" });

    expect(mirror("a1")?.title).toBe("Kenny");
  });

  test("rebuilds the fts table on a tokenizer change without re-reading the model table", async () => {
    await build();
    insert("a1", { headline: "Kenny" });
    db.run(`DROP TRIGGER "${TABLE}_search_ai"`);
    db.run(`DROP TRIGGER "${TABLE}_search_au"`);

    const index = new SearchIndex(owner as never, { enabled: true, tokenizer: "trigram" });
    await index.ensureSchema();

    expect(mirror("a1")?.title).toBe("Kenny");
    expect(matchIds('"enn"')).toEqual(["a1"]);
  });
});

describe("SearchIndex through SqlDocumentStore", () => {
  test("mirrors documents written through the store", async () => {
    const store = await openStore();

    const doc = await store.create({ headline: "Kenny Park", keywords: ["alpha"], histories: [] });

    expect(mirror(doc.id)?.title).toBe("Kenny Park");
    expect(matchIds('"alpha"')).toEqual([doc.id]);
  });

  test("mirrors an update and clears on remove", async () => {
    const store = await openStore();
    const doc = await store.create({ headline: "Kenny Park", keywords: [], histories: [] });

    await store.update(doc.id, { headline: "Renamed Person" });
    expect(matchIds('"Renamed"')).toEqual([doc.id]);

    await store.remove(doc.id);
    expect(mirror(doc.id)).toBeUndefined();
  });

  test("writes no mirror rows when disabled", async () => {
    const store = await openStore({ enabled: false });

    await store.create({ headline: "Kenny Park", keywords: [], histories: [] });

    const tables = db.query(`SELECT "name" FROM "sqlite_master" WHERE "type" = 'table'`).all() as { name: string }[];
    expect(tables.map((row) => row.name)).not.toContain("search_doc");
  });

  test("rejects a model that would shadow the mirror tables", async () => {
    const index = new SearchIndex(owner as never, { enabled: true, tokenizer: DEFAULT_TOKENIZER });
    const store = new SqlDocumentStore(
      storeOwnerFor(index) as never,
      searchTestConstant as never,
      { ...searchTestDatabase, refName: "search_doc" } as never,
      new DocumentSchema(),
    );

    await expect(store.ensure()).rejects.toThrow("Invalid database identifier: search_doc");
  });
});

describe("search query", () => {
  const q = documentQueryHelper;
  const doc = (headline: string, extra: Partial<DocInput> = {}) => ({
    headline,
    keywords: [],
    histories: [],
    ...extra,
  });

  // The title hit is created in the middle, so only the bm25 score can put it first.
  const seedRanked = async (store: SqlDocumentStore) => ({
    firstDesc: await store.create(doc("Alpha Person", { summary: "reviewed by Kenny" })),
    inTitle: await store.create(doc("Kenny Park")),
    lastDesc: await store.create(doc("Beta Person", { summary: "greeted Kenny" })),
  });

  test("lets an explicit sort win, and reads an empty sort as relevance", async () => {
    const store = await openStore();
    const { firstDesc, inTitle, lastDesc } = await seedRanked(store);

    expect(await store.findIds(q.search("Kenny"), { sort: { headline: 1 } })).toEqual([
      firstDesc.id,
      lastDesc.id,
      inTitle.id,
    ]);
    // `relevance` arrives from the filter as an empty sort map.
    expect((await store.findIds(q.search("Kenny"), { sort: {} }))[0]).toBe(inTitle.id);
  });

  test("matches a prefix only when asked", async () => {
    const store = await openStore();
    const only = await store.create(doc("Kenny Park"));

    expect(await store.findIds(q.search("Ken"))).toEqual([]);
    expect(await store.findIds(q.search("Ken", { prefix: true }))).toEqual([only.id]);
  });

  test("matches nothing on blank input rather than everything", async () => {
    const store = await openStore();
    await store.create(doc("Kenny Park"));

    expect(await store.findIds(q.search("   "))).toEqual([]);
    expect(await store.count(q.all(q.search(""), {}))).toBe(0);
  });

  test("rejects a search that a join cannot express", async () => {
    const store = await openStore();

    await expect(store.find(q.any(q.search("Kenny"), { headline: "Alpha" }))).rejects.toThrow(
      "must sit at an AND position",
    );
    await expect(store.find(q.not(q.search("Kenny")))).rejects.toThrow("must sit at an AND position");
  });

  test("rejects a query-level write carrying a search", async () => {
    const store = await openStore();

    await expect(store.updateManyByQuery(q.search("Kenny"), { headline: "Alpha" })).rejects.toThrow(
      "q.search() cannot be used in updateManyByQuery",
    );
  });

  test("rejects weights that do not line up with the index columns", async () => {
    const store = await openStore();

    await expect(store.find(q.search("Kenny", { weights: [1, 2] }))).rejects.toThrow("must be 4 finite");
    await expect(store.find(q.search("Kenny", { weights: [1, 2, 3, Number.NaN] }))).rejects.toThrow("must be 4 finite");
    // Postgres ranks by weight class and has no reading for a negative one, so no engine takes it.
    await expect(store.find(q.search("Kenny", { weights: [1, -2, 3, 0] }))).rejects.toThrow("non-negative");
  });

  test("names the model and the env var when the index is switched off", async () => {
    const store = await openStore({ enabled: false });

    const failure = store.find(q.search("Kenny"));
    await expect(failure).rejects.toThrow(TABLE);
    await expect(failure).rejects.toThrow("AKAN_SEARCH_ENABLED");
    await expect(failure).rejects.toMatchObject({ code: "searchUnavailable", statusCode: 500 });
  });
});

describe("SearchIndex toggle", () => {
  test("drops model triggers and writes the marker when disabled", async () => {
    await build();
    insert("a1", { headline: "Kenny" });

    await build({ enabled: false });
    insert("a2", { headline: "Later" });

    expect(owner.getMeta("search:disabled")).toBe("1");
    expect(mirror("a2")).toBeUndefined();
    // Existing data is kept: flipping a boolean must not be destructive.
    expect(mirror("a1")?.title).toBe("Kenny");
  });

  test("reconciles everything when re-enabled after a disabled write", async () => {
    await build();
    await build({ enabled: false });
    insert("a1", { headline: "Written While Off" });
    expect(mirror("a1")).toBeUndefined();

    await build();

    expect(mirror("a1")?.title).toBe("Written While Off");
    expect(owner.getMeta("search:disabled")).toBeUndefined();
  });

  test("fails the boot with the escape hatch named when the index cannot be built", async () => {
    const index = new SearchIndex(owner as never, { enabled: true, tokenizer: "nosuchtokenizer" });

    // Deliberately fatal: a half-built index would raise on every search instead of once, here.
    await expect(index.ensureSchema()).rejects.toThrow("AKAN_SEARCH_ENABLED=0");
  });

  test("creates no tables when disabled from the start", async () => {
    await build({ enabled: false });

    const tables = db.query(`SELECT "name" FROM "sqlite_master" WHERE "type" = 'table'`).all() as { name: string }[];
    expect(tables.map((row) => row.name)).not.toContain("search_doc");
  });
});

describe("SearchIndex optimize", () => {
  test("merges segments and leaves every document still findable", async () => {
    const index = await build();
    for (let idx = 0; idx < 20; idx += 1) insert(`a${idx}`, { headline: `Kenny ${idx}` });

    expect(await index.optimize()).toBe(true);

    expect(matchIds('"kenny"')).toHaveLength(20);
  });

  test("does nothing when the index is switched off", async () => {
    const index = await build({ enabled: false });

    expect(await index.optimize()).toBe(false);
  });

  test("yields to a process that already holds the claim", async () => {
    const index = await build();
    // The scheduler lock is per-process, so the shared claim is the only thing stopping a fleet-wide pile-up.
    await owner.setMeta("search:lock:__optimize", String(Date.now()));

    expect(await index.optimize()).toBe(false);
  });

  test("reports failure instead of throwing when the index table is gone", async () => {
    const index = await build();
    db.run(`DROP TABLE "search_fts"`);

    expect(await index.optimize()).toBe(false);
  });

  test("lets only one of two overlapping runs take the claim", async () => {
    const index = await build();

    // One conditional upsert, so it holds without `transaction()`, which would collide with an open one.
    const results = await Promise.all([index.optimize(), index.optimize()]);

    expect(results.filter(Boolean)).toHaveLength(1);
  });

  test("takes over a claim left behind by a process that died", async () => {
    const index = await build();
    await owner.setMeta("search:lock:__optimize", String(Date.now() - 11 * 60 * 1000));

    expect(await index.optimize()).toBe(true);
  });

  test("leaves behind a claim that was taken over while it worked", async () => {
    const index = await build();
    const stolen = String(Date.now() + 1000);
    const client = owner.getConnection();
    const execute = client.execute.bind(client);
    client.execute = async (sql: string, params?: unknown[] | Record<string, unknown>) => {
      const result = await execute(sql, params);
      // Stall long enough for the claim to expire and another process to take it, then finish anyway.
      if (sql.includes("'merge'")) await owner.setMeta("search:lock:__optimize", stolen);
      return result;
    };

    await index.optimize();

    // An unconditional release would drop the new owner's claim and let a third process start merging.
    expect(owner.getMeta("search:lock:__optimize")).toBe(stolen);
  });
});

describe("SearchIndex schema failure", () => {
  const ftsExists = () =>
    !!db.query(`SELECT "name" FROM "sqlite_master" WHERE "type" = 'table' AND "name" = 'search_fts'`).get();

  test("keeps model writes working when the index cannot be created", async () => {
    await build();
    const bad = new SearchIndex(owner as never, { enabled: true, tokenizer: "no_such_tokenizer" });

    await expect(bad.ensureSchema()).rejects.toThrow("no_such_tokenizer");

    // Triggers left over the dropped table would fail every indexed write, on every process using the database.
    expect(ftsExists()).toBe(false);
    expect(() => insert("a1", { headline: "Kenny" })).not.toThrow();
  });

  test("recreates an index that a failed boot left missing, losing nothing", async () => {
    await build();
    const bad = new SearchIndex(owner as never, { enabled: true, tokenizer: "no_such_tokenizer" });
    await expect(bad.ensureSchema()).rejects.toThrow("no_such_tokenizer");
    insert("a1", { headline: "Kenny" });

    // The failed boot never wrote a hash, so the stored one still matches this tokenizer.
    await build();

    expect(ftsExists()).toBe(true);
    // Written while the index was gone: the model triggers kept `search_doc` current, so `rebuild` picks it up.
    expect(matchIds('"Kenny"')).toEqual(["a1"]);
  });
});
