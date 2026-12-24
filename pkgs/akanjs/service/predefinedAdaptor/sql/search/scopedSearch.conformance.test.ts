import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { enumOf, FIELD_META, ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import {
  by,
  type DatabaseCls,
  DatabaseRegistry,
  type DocumentQuery,
  documentQueryHelper as q,
  DocumentSchema,
  from,
  into,
} from "akanjs/document";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../../test/conformance";
import { SqlDocumentStore } from "../SqlDocumentStore";
import { SearchScope } from "./scope";

class ScopeConfKind extends enumOf("scopeConfKind", ["memo", "talk"] as const) {}
class ScopeConfInput extends via((f) => ({
  org: f(ID),
  room: f(ID).optional(),
  owner: f(String).optional(),
  kind: f(ScopeConfKind, { default: "memo" }),
  members: f([ID]),
  headline: f(String, { text: "title" }),
  body: f(String, { text: "desc" }).optional(),
})) {}
class ScopeConfObject extends via(ScopeConfInput, (f) => ({ key: f.secret(String).optional() })) {}
class ScopeConfLight extends via(ScopeConfObject, ["headline"] as const, () => ({})) {}
class ScopeConfFull extends via(ScopeConfObject, ScopeConfLight, () => ({})) {}
class ScopeConfInsight extends via(ScopeConfFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) })) {}
const constant = ConstantRegistry.buildModel(
  "scopeConf",
  ScopeConfInput,
  ScopeConfObject,
  ScopeConfFull,
  ScopeConfLight,
  ScopeConfInsight,
  { ScopeConfInput, ScopeConfObject, ScopeConfFull, ScopeConfLight, ScopeConfInsight },
);
class ScopeConfFilter extends from(ScopeConfFull, () => ({ query: {}, sort: {} })) {}
class ScopeConfDoc extends by(ScopeConfFull) {}
class ScopeConfModel extends into(ScopeConfDoc, ScopeConfFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "scopeConf",
  ScopeConfInput as unknown as DatabaseCls<InstanceType<typeof ScopeConfInput>>,
  ScopeConfDoc,
  ScopeConfModel,
  ScopeConfObject,
  ScopeConfInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  ScopeConfFilter,
);

const schemaOf = () =>
  new DocumentSchema()
    .index({ removedAt: 1, org: 1, createdAt: -1 })
    .index({ room: 1, createdAt: -1 })
    .index({ owner: 1, kind: 1 });
const storeOn = async (driver: SqlDriver) => {
  const store = new SqlDocumentStore(driver.database, constant, database, schemaOf(), driver.dialect);
  await store.ensure();
  return store;
};
const idOf = (kind: string, idx: number) => `${kind}${idx.toString(16).padStart(23, "0")}`;

interface Row {
  id: string;
  org: string;
  room?: string;
  owner?: string;
  headline: string;
  body?: string;
}

describe("the fields a search is read by", () => {
  const fields = ScopeConfDoc[FIELD_META] as unknown as Parameters<typeof SearchScope.pathsOf>[0];

  test("are the ids and plain strings leading an index, past the base columns", () => {
    expect(SearchScope.pathsOf(fields, schemaOf().indexes)).toEqual(["org", "owner", "room"]);
  });

  test("leave out what a value does not set apart, or must not be copied", () => {
    const { indexes } = new DocumentSchema()
      .index({ kind: 1, createdAt: -1 })
      .index({ members: 1 })
      .index({ key: 1, createdAt: -1 })
      .index({ headline: 1 }, { unique: true })
      .index({ createdAt: -1 });
    expect(SearchScope.pathsOf(fields, indexes)).toEqual([]);
  });

  test("are taken from AND positions only, whole lists or none", () => {
    const paths = ["org", "room"];
    expect(SearchScope.valuesOf(q.all({ org: "a", kind: "memo" }, { room: q.oneOf(["x", "y", "x"]) }), paths)).toEqual([
      ["a"],
      ["x", "y"],
    ]);
    expect(SearchScope.valuesOf({ org: { eq: "a" } }, paths)).toEqual([["a"]]);
    for (const query of [
      q.any({ org: "a" }, { org: "b" }),
      q.not({ org: "a" }),
      { org: q.ne("a") },
      { org: null },
      { org: q.oneOf(["a", null]) },
      { org: q.oneOf([]) },
      { org: "a".repeat(SearchScope.maxLength + 1) },
    ])
      expect(SearchScope.valuesOf(query as DocumentQuery, paths)).toEqual([]);
  });
});

const describeDriver = (kind: SqlDriverKind, tokenizer: string) => {
  describe(`a search inside a tenant (${kind}, ${tokenizer})`, () => {
    let driver: SqlDriver;
    let store: SqlDocumentStore;
    let rows: Row[] = [];
    const words = ["meeting", "budget", "회의록을", "deadline", "report"];
    const make = async (row: Omit<Row, "id">) =>
      ((await store.create({ kind: "memo", members: [], ...row })) as { id: string }).id;
    const idsOf = async (query: DocumentQuery) => (await store.findIds(query)).sort();
    const expected = (matches: (row: Row) => boolean) =>
      rows
        .filter(matches)
        .map(({ id }) => id)
        .sort();

    beforeAll(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind, { search: { tokenizer } });
      store = await storeOn(driver);
    });
    afterAll(async () => {
      await driver?.close();
    });
    beforeEach(async () => {
      await driver.database.getConnection().execute(`DELETE FROM "scopeConf"`);
      rows = [];
      for (let idx = 0; idx < 240; idx++) {
        const org = idOf("a", idx % 7 ? 1 : (idx / 7) % 4);
        const row = {
          org,
          room: idx % 4 ? idOf("b", idx % 6) : undefined,
          owner: idx % 3 ? `team-${idx % 5}` : `한 사람 ${idx % 2}`,
          headline: `${words[idx % words.length]} ${idx}`,
          body: idx % 2 ? words[(idx + 2) % words.length] : undefined,
        };
        rows.push({ ...row, id: await make(row) });
      }
    });

    test("finds what every row put to the same test finds", async () => {
      const holds = (word: string) => (row: Row) => `${row.headline} ${row.body ?? ""}`.includes(word);
      for (const word of words) {
        const search = q.search(word);
        const has = holds(word);
        expect(await idsOf(search)).toEqual(expected(has));
        for (const idx of [0, 1, 2, 9])
          expect(await idsOf(q.all({ org: idOf("a", idx) }, search))).toEqual(
            expected((row) => has(row) && row.org === idOf("a", idx)),
          );
        const rooms = [idOf("b", 1), idOf("b", 2), idOf("b", 77)];
        expect(await idsOf(q.all(search, { room: q.oneOf(rooms) }))).toEqual(
          expected((row) => has(row) && !!row.room && rooms.includes(row.room)),
        );
        expect(await idsOf(q.all({ org: idOf("a", 1), room: q.oneOf(rooms) }, search))).toEqual(
          expected((row) => has(row) && row.org === idOf("a", 1) && !!row.room && rooms.includes(row.room)),
        );
        for (const owner of ["team-1", "한 사람 0", "team", ""])
          expect(await idsOf(q.all({ owner }, search))).toEqual(expected((row) => has(row) && row.owner === owner));
        expect(await idsOf(q.all(q.any({ org: idOf("a", 2) }, { org: idOf("a", 3) }), search))).toEqual(
          expected((row) => has(row) && [idOf("a", 2), idOf("a", 3)].includes(row.org)),
        );
        expect(await idsOf(q.all(q.empty("room"), search))).toEqual(expected((row) => has(row) && !row.room));
      }
    });

    test("takes a list longer than the index is asked for", async () => {
      const rooms = Array.from({ length: 300 }, (_, idx) => idOf("b", idx));
      expect(await idsOf(q.all({ room: q.oneOf(rooms) }, q.search("budget")))).toEqual(
        expected((row) => !!row.room && `${row.headline} ${row.body ?? ""}`.includes("budget")),
      );
    });

    test("follows a document to its new tenant, away on removal, and back", async () => {
      const [org, next] = [idOf("a", 40), idOf("a", 41)];
      const id = await make({ org, headline: "wandering memo" });
      const inOrg = async (value: string) => await store.findIds(q.all({ org: value }, q.search("wandering")));
      expect(await inOrg(org)).toEqual([id]);
      await store.updateManyByQuery({ id }, { org: next });
      expect(await inOrg(org)).toEqual([]);
      expect(await inOrg(next)).toEqual([id]);
      await store.remove(id);
      expect(await inOrg(next)).toEqual([]);
      await driver.database.getConnection().execute(`UPDATE "scopeConf" SET "removedAt" = NULL WHERE "id" = ?`, [id]);
      expect(await inOrg(next)).toEqual([id]);
    });

    test("never takes a tenant's id or the model's name for a word of a document", async () => {
      for (const text of [idOf("a", 1), "scopeConf", `scopeConfx${idOf("a", 1)}`, "team-1", "scope"])
        expect(await store.findIds(q.search(text, { prefix: true }))).toEqual([]);
    });

    test("counts and orders inside the tenant as it does without one", async () => {
      const search = q.search("meeting");
      const query = q.all({ org: idOf("a", 1) }, search);
      const inTenant = new Set(expected((row) => row.org === idOf("a", 1)));
      const ranked = (await store.findIds(search)).filter((id) => inTenant.has(id));
      expect(await store.findIds(query)).toEqual(ranked);
      expect(await store.count(query)).toBe(ranked.length);
      expect(await store.findIds(query, { skip: 5, limit: 7 })).toEqual(ranked.slice(5, 12));
    });

    test("holds a document to every search of the query, ordered by the first", async () => {
      const query = q.all({ org: idOf("a", 1) }, q.search("meeting"), q.search("deadline"));
      expect(await idsOf(query)).toEqual(
        expected((row) => {
          const text = `${row.headline} ${row.body ?? ""}`;
          return row.org === idOf("a", 1) && text.includes("meeting") && text.includes("deadline");
        }),
      );
      expect(await idsOf(q.all(q.search("meeting"), q.search("nothing")))).toEqual([]);
    });

    test.if(kind === "postgres")("is planned with its own word and tenant however often it ran", async () => {
      const ran = await driver.database.transaction(async () => {
        const query = q.all({ org: idOf("a", 2) }, q.search("meeting"));
        const found = [];
        for (let run = 0; run < 8; run++) found.push((await store.findIds(query)).length, await store.count(query));
        const kept = await driver.database
          .getConnection()
          .prepare(`SELECT count(*) AS "count" FROM pg_prepared_statements WHERE statement LIKE '%"search_doc" d%'`)
          .get<{ count: number }>();
        return { found: new Set(found).size, kept: kept?.count };
      });
      expect(ran).toEqual({ found: 1, kept: 0 });
    });

    test.if(kind === "sqlite")("asks the index for the tenant's rows alone", async () => {
      const index = driver.database.getSearchIndex();
      const query = { ref: "scopeConf", text: "meeting", prefix: false, columns: undefined, weights: [10, 1, 3, 0] };
      const readBy = async (within?: DocumentQuery) => {
        const found = index?.join(query, within);
        const row = await driver.database
          .getConnection()
          .prepare(`SELECT count(*) AS "count" FROM ${found?.sql}`)
          .get<{ count: number }>(...(found?.params ?? []));
        return row?.count;
      };
      const meets = (row: Row) => `${row.headline} ${row.body ?? ""}`.includes("meeting");
      const inOrg = expected((row) => meets(row) && row.org === idOf("a", 2)).length;
      expect(inOrg).toBeGreaterThan(0);
      expect(await readBy()).toBe(expected(meets).length);
      expect(await readBy({ org: idOf("a", 2) })).toBe(inOrg);
      expect(await readBy(q.all(q.search("meeting"), { org: q.oneOf([idOf("a", 2)]) }))).toBe(inOrg);
      expect(await readBy(q.any({ org: idOf("a", 2) }))).toBe(expected(meets).length);
    });
  });
};

describe.if(ConformanceEnv.sqlDrivers("search statistics").includes("postgres"))("a large rebuild on Postgres", () => {
  test("counts the index again, so a small tenant's search is planned from its own rows", async () => {
    const driver = await ConformanceEnv.openSqlDriver("postgres");
    try {
      const conn = driver.database.getConnection();
      const counted = async () =>
        (
          await conn
            .prepare(
              `SELECT count(*) AS "count" FROM pg_stats WHERE schemaname = current_schema() AND tablename = 'search_doc' AND attname = 'tsv'`,
            )
            .get<{ count: number }>()
        )?.count;
      await storeOn(driver);
      expect(await counted()).toBe(0);
      await driver.database.getSearchIndex()?.suspend(database);
      await conn.execute(
        `INSERT INTO "scopeConf" ("id", "createdAt", "updatedAt", "_doc") SELECT lpad(n::text, 24, '0'), n, n, jsonb_build_object('org', lpad((n % 50)::text, 24, '0'), 'headline', 'meeting ' || n) FROM generate_series(1, 6000) n`,
      );
      expect(await driver.database.getSearchIndex()?.resume(constant, database)).toBe(true);
      expect(await counted()).toBe(1);
    } finally {
      await driver.close();
    }
  });
});

describe("another release on the same file", () => {
  let driver: SqlDriver;
  let other: SqlDriver;
  let store: SqlDocumentStore;
  const org = idOf("a", 1);
  const room = idOf("b", 1);
  const write = async (headline: string) => await store.create({ kind: "memo", members: [], org, room, headline });
  const found = async (query: DocumentQuery) => (await store.findIds(q.all(query, q.search("budget")))).length;

  beforeEach(async () => {
    driver = await ConformanceEnv.openSqlDriver("sqlite");
    store = await storeOn(driver);
    await write("budget one");
    other = await driver.sibling();
  });
  afterEach(async () => {
    await other.close();
    await driver.close();
  });

  test("that keeps no tenant beside a row leaves the running one its answers", async () => {
    const conn = other.database.getConnection();
    const triggers = await conn
      .prepare(`SELECT "name", "sql" FROM "sqlite_master" WHERE "type" = 'trigger' AND "tbl_name" = 'search_doc'`)
      .all<{ name: string; sql: string }>();
    for (const { name } of triggers) await conn.execute(`DROP TRIGGER "${name}"`);
    await conn.execute(`DROP TABLE "search_fts"`);
    await conn.execute(
      `CREATE VIRTUAL TABLE "search_fts" USING fts5("title", "desc", "tag", "filter", content='search_doc', content_rowid='fid')`,
    );
    for (const { sql } of triggers)
      await conn.execute(sql.replaceAll(', "scope"', "").replaceAll(/, (?:new|old)\."scope"/g, ""));
    await conn.execute(`INSERT INTO "search_fts"("search_fts") VALUES('rebuild')`);
    expect(await found({ org })).toBe(1);
    await write("budget two");
    expect(await found({ org })).toBe(2);
    expect(await found({ org: idOf("a", 2) })).toBe(0);
  });

  test("that narrows a search by fewer fields hides no row it writes the triggers for", async () => {
    const narrower = new DocumentSchema().index({ removedAt: 1, org: 1, createdAt: -1 });
    await new SqlDocumentStore(other.database, constant, database, narrower, other.dialect).ensure();
    await write("budget two");
    expect(await found({ room })).toBe(2);
    await store.ensure();
    expect(await found({ room })).toBe(2);
  });
});

describe("a mirror an earlier release built", () => {
  let driver: SqlDriver;

  beforeEach(async () => {
    driver = await ConformanceEnv.openSqlDriver("sqlite");
  });
  afterEach(async () => {
    await driver?.close();
  });

  test("names every row's tenant after the first boot", async () => {
    const store = await storeOn(driver);
    const [org, other] = [idOf("a", 1), idOf("a", 2)];
    const { id } = (await store.create({ org, headline: "Kept meeting", members: [], kind: "memo" })) as { id: string };
    await store.create({ org: other, headline: "Other meeting", members: [], kind: "memo" });
    const conn = driver.database.getConnection();
    for (const suffix of ["ai", "ad", "au"]) await conn.execute(`DROP TRIGGER "search_doc_${suffix}"`);
    for (const suffix of ["ai", "au", "soft", "ad"]) await conn.execute(`DROP TRIGGER "scopeConf_search_${suffix}"`);
    await conn.execute(`DROP TABLE "search_fts"`);
    await conn.execute(`ALTER TABLE "search_doc" DROP COLUMN "scope"`);
    await conn.execute(
      `CREATE VIRTUAL TABLE "search_fts" USING fts5("title", "desc", "tag", "filter", content='search_doc', content_rowid='fid', tokenize='unicode61 remove_diacritics 2')`,
    );
    await conn.execute(`UPDATE "_akan_meta" SET "value" = 'earlier' WHERE "key" LIKE 'search:%'`);

    driver = await driver.restart();
    const restarted = await storeOn(driver);
    expect(await restarted.findIds(q.all({ org }, q.search("meeting")))).toEqual([id]);
    expect(await restarted.findIds(q.search("meeting"))).toHaveLength(2);
  });
});

for (const kind of ConformanceEnv.sqlDrivers("scoped text search"))
  for (const tokenizer of ["unicode61 remove_diacritics 2", "trigram"]) describeDriver(kind, tokenizer);
