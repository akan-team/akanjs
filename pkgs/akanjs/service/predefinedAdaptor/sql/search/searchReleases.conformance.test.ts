import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Int } from "akanjs/base";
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
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../../../test/conformance";
import { SqlDocumentStore } from "../SqlDocumentStore";
import type { SearchIndexOwner } from "./types";

/** One model as a release of an app declares it: which of its two texts a search reads. */
const releaseOf = (searched: "headline" | "summary" | null) => {
  class ReleaseConfInput extends via((f) => ({
    headline: f(String, searched === "headline" ? { text: "title" } : {}),
    summary: f(String, searched === "summary" ? { text: "desc" } : {}),
  })) {}
  class ReleaseConfObject extends via(ReleaseConfInput, () => ({})) {}
  class ReleaseConfLight extends via(ReleaseConfObject, ["headline"] as const, () => ({})) {}
  class ReleaseConfFull extends via(ReleaseConfObject, ReleaseConfLight, () => ({})) {}
  class ReleaseConfInsight extends via(ReleaseConfFull, (f) => ({
    count: f(Int, { default: 0, accumulate: {} }),
  })) {}
  const constant = ConstantRegistry.buildModel(
    "releaseConf",
    ReleaseConfInput,
    ReleaseConfObject,
    ReleaseConfFull,
    ReleaseConfLight,
    ReleaseConfInsight,
    { ReleaseConfInput, ReleaseConfObject, ReleaseConfFull, ReleaseConfLight, ReleaseConfInsight },
  );
  class ReleaseConfFilter extends from(ReleaseConfFull, () => ({ query: {}, sort: {} })) {}
  class ReleaseConfDoc extends by(ReleaseConfFull) {}
  class ReleaseConfModel extends into(ReleaseConfDoc, ReleaseConfFilter, constant, () => ({})) {}
  const database = DatabaseRegistry.buildModel(
    "releaseConf",
    ReleaseConfInput as unknown as DatabaseCls<InstanceType<typeof ReleaseConfInput>>,
    ReleaseConfDoc,
    ReleaseConfModel,
    ReleaseConfObject,
    ReleaseConfInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
    ReleaseConfFilter,
  );
  return { constant, database };
};
const byHeadline = releaseOf("headline");
const bySummary = releaseOf("summary");
const unsearched = releaseOf(null);

const describeDriver = (kind: SqlDriverKind) => {
  describe(`a search index from one release to another (${kind})`, () => {
    let driver: SqlDriver;
    let servers: SqlDriver[] = [];

    beforeEach(async () => {
      driver = await ConformanceEnv.openSqlDriver(kind);
    });
    afterEach(async () => {
      for (const server of servers) await server.close();
      servers = [];
      await driver.close();
    });

    const serverOf = async ({ constant, database }: typeof byHeadline, url?: string) => {
      const server = url ? await driver.through(url) : await driver.sibling();
      servers.push(server);
      const store = new SqlDocumentStore(server.database, constant, database, new DocumentSchema(), server.dialect);
      return { server, store };
    };
    const start = async (release: typeof byHeadline, url?: string) => {
      const { server, store } = await serverOf(release, url);
      await store.ensure();
      const make = async (headline: string, summary: string) =>
        ((await store.create({ headline, summary })) as { id: string }).id;
      const found = async (text: string) => (await store.findIds(q.search(text))).sort();
      return { make, found, store, retry: async () => await server.database.getSearchIndex()?.retryPending() };
    };
    /** A start whose process is gone once the rows are written: nothing after that reaches the database. */
    const killedStart = async (release: typeof byHeadline) => {
      const { server, store } = await serverOf(release);
      const owner = server.database as Pick<SearchIndexOwner, "getConnection" | "setMeta">;
      const connection = owner.getConnection();
      const setMeta = owner.setMeta.bind(owner);
      let isGone = false;
      const alive = <T>(run: () => T) => {
        if (isGone) throw new Error("killed");
        return run();
      };
      const writes = spyOn(owner, "setMeta").mockImplementation(async (key, value) => {
        await alive(() => setMeta(key, value));
      });
      const statements = spyOn(owner, "getConnection").mockReturnValue({
        prepare: (sql) => alive(() => connection.prepare(sql)),
        close: () => connection.close(),
        execute: async (sql, params) => {
          const done = await alive(() => connection.execute(sql, params));
          isGone = sql.trimStart().startsWith('INSERT INTO "search_doc"');
          return done;
        },
      });
      try {
        await expect(store.ensure()).rejects.toThrow("killed");
      } finally {
        writes.mockRestore();
        statements.mockRestore();
      }
    };

    test("is written anew by a release that comes back after the next one was killed in its start", async () => {
      const first = await start(byHeadline);
      const before = await first.make("Quarterly", "hidden");
      expect(await first.found("quarterly")).toEqual([before]);

      await killedStart(bySummary);
      const back = await start(byHeadline);
      await driver.database.setMeta("search:lock:releaseConf", "0");
      expect(await back.retry()).toBe(0);

      const after = await back.make("Quarterly again", "hidden");
      expect(await back.found("quarterly")).toEqual([before, after].sort());
      expect(await back.found("again")).toEqual([after]);
      expect(await back.found("hidden")).toEqual([]);
    });

    test.if(kind === "sqlite")("another process sees all of a ref's triggers replaced at once", async () => {
      const first = await start(byHeadline);
      const { server, store } = await serverOf(bySummary);
      const owner = server.database as Pick<SearchIndexOwner, "getConnection">;
      const connection = owner.getConnection();
      const outside = driver.database
        .getConnection()
        .prepare(`SELECT "sql" FROM "sqlite_master" WHERE "type" = 'trigger' AND "tbl_name" = 'releaseConf'`);
      const seen = new Set<string>();
      const statements = spyOn(owner, "getConnection").mockReturnValue({
        prepare: (sql) => connection.prepare(sql),
        close: () => connection.close(),
        execute: async (sql, params) => {
          const done = await connection.execute(sql, params);
          seen.add(JSON.stringify(await outside.all()));
          return done;
        },
      });
      try {
        await store.ensure();
      } finally {
        statements.mockRestore();
      }
      expect(seen.size).toBe(2);
      const made = await first.make("three", "Newcomer");
      expect(await store.findIds(q.search("newcomer"))).toEqual([made]);
    });

    describe("and leaves its hash as it was, as 4.0.0 does,", () => {
      const markOf = async () => (await driver.database.getMeta("search:ref:releaseConf")) ?? "";
      const leaveMark = async (mark: string) => {
        expect(mark).not.toBe("");
        await driver.database.setMeta("search:ref:releaseConf", mark);
        await driver.database.setMeta("search:lock:releaseConf", "0");
      };

      test("a killed start of another release is seen by its triggers", async () => {
        const first = await start(byHeadline);
        const before = await first.make("Quarterly", "hidden");
        const mark = await markOf();
        await killedStart(bySummary);
        await driver.database.getConnection().execute(`DELETE FROM "search_doc" WHERE "ref" = 'releaseConf'`);
        await leaveMark(mark);

        const back = await start(byHeadline);
        const after = await back.make("Quarterly again", "hidden");
        expect(await back.found("quarterly")).toEqual([before, after].sort());
        expect(await back.found("hidden")).toEqual([]);
      });

      test("a release that searched no field is seen by the triggers that are gone", async () => {
        await start(byHeadline);
        const mark = await markOf();
        const between = await start(unsearched);
        const made = await between.make("Newcomer", "three");
        await leaveMark(mark);

        const back = await start(byHeadline);
        expect(await back.found("newcomer")).toEqual([made]);
      });
    });

    describe.if(kind === "postgres")("on a trigger that is in place under its name", () => {
      const triggersOf = async () => {
        const rows = await driver.database
          .getConnection()
          .prepare(
            `SELECT tgname AS "name", xmin::text AS "madeBy", pg_get_triggerdef(oid) AS "definition"
             FROM pg_trigger WHERE tgrelid = to_regclass('"releaseConf"') AND NOT tgisinternal ORDER BY tgname`,
          )
          .all<{ name: string; madeBy: string; definition: string }>();
        expect(rows).toHaveLength(4);
        return rows;
      };

      test("replaces it where it is another one, and only there", async () => {
        const first = await start(byHeadline);
        const made = await triggersOf();
        await driver.database.setMeta("search:ref:releaseConf", "another release");
        await start(byHeadline);
        expect(await triggersOf()).toEqual(made);

        const { definition = "" } = made.find(({ name }) => name.endsWith("_au")) ?? {};
        const deaf = definition
          .replace("CREATE TRIGGER", "CREATE OR REPLACE TRIGGER")
          .replace(/WHEN .+ EXECUTE/, "WHEN (false) EXECUTE");
        await driver.database.getConnection().execute(deaf);
        const id = await first.make("Quarterly", "none");
        await first.store.updateOneByQuery({ id }, { headline: "Turned" });
        expect(await first.found("turned")).toEqual([]);

        await driver.database.setMeta("search:ref:releaseConf", "another release");
        const next = await start(byHeadline);
        expect((await triggersOf()).map((trigger) => trigger.definition)).toEqual(
          made.map((trigger) => trigger.definition),
        );
        expect(await next.found("turned")).toEqual([id]);
        await next.store.updateOneByQuery({ id }, { headline: "Again" });
        expect(await next.found("again")).toEqual([id]);
      });
    });

    test.if(kind === "postgres")("is trusted by a role that may not read the body of a function", async () => {
      const name = ConformanceEnv.uniqueName("unread");
      const role = await ConformanceEnv.createPostgresLoginRole(name);
      const connection = driver.database.getConnection();
      //? The rights on `pg_proc` are those of one database, so taking them away here is felt by no other test.
      await connection.execute(`CREATE DATABASE "${name}" OWNER "${name}"`);
      const inside = (from: string) => Object.assign(new URL(from), { pathname: `/${name}`, search: "" }).toString();
      const { default: postgres } = await import("postgres");
      const admin = postgres(inside(ConformanceEnv.url("postgres") as string), { max: 1 });
      try {
        const first = await start(byHeadline, inside(role.url));
        const before = await first.make("Quarterly", "hidden");
        const [{ others }] = await admin.unsafe<[{ others: string }]>(
          `SELECT string_agg(quote_ident(attname), ', ') AS "others" FROM pg_attribute WHERE attrelid = 'pg_proc'::regclass AND attnum > 0 AND attname <> 'prosrc'`,
        );
        await admin.unsafe(`REVOKE SELECT ON pg_proc FROM PUBLIC; GRANT SELECT (${others}) ON pg_proc TO PUBLIC`);
        const markOf = async () =>
          await admin.unsafe(`SELECT * FROM "_akan_meta" WHERE "key" = 'search:ref:releaseConf'`);
        const mark = [...(await markOf())];

        const next = await start(byHeadline, inside(role.url));
        const after = await next.make("Quarterly again", "hidden");
        expect(await next.found("quarterly")).toEqual([before, after].sort());
        expect([...(await markOf())]).toEqual(mark);
      } finally {
        await admin.end();
        for (const server of servers) await server.close();
        await connection.execute(`DROP DATABASE "${name}" WITH (FORCE)`);
        await role.drop();
      }
    });

    test.if(kind === "sqlite")(
      "outwaits a process that holds the file for longer than a request waits",
      async () => {
        await driver.close();
        driver = await ConformanceEnv.openSqlDriver(kind, { sqlite: { busyTimeoutMs: 200 } });
        const first = await start(byHeadline);
        const long = Array.from({ length: 20_000 }, (_, idx) => `word${idx}`).join(" ");
        for (let idx = 0; idx < 30; idx += 1) await first.make(`Quarterly ${long}`, "none");
        const index = driver.database.getSearchIndex();
        const { constant, database } = byHeadline;
        await index?.suspend(database);
        await driver.database.getConnection().execute(`DELETE FROM "search_doc"`);

        const { filePath } = (driver.database as unknown as { config: { filePath: string } }).config;
        const other = new Database(filePath);
        try {
          const written = index?.resume(constant, database);
          while (!other.query(`SELECT 1 FROM "_akan_meta" WHERE "key" = 'search:lock:releaseConf'`).get())
            await Bun.sleep(1);
          other.run("PRAGMA busy_timeout = 1000");
          other.run("BEGIN IMMEDIATE");
          await Bun.sleep(1000);
          expect(await driver.database.getMeta("search:ref:releaseConf")).toBe("");
          other.run("COMMIT");
          expect(await written).toBe(true);
        } finally {
          other.close();
        }
      },
      60_000,
    );

    test("holds what was written while a release searched no field of the model", async () => {
      const first = await start(byHeadline);
      const kept = await first.make("Quarterly", "one");
      const changed = await first.make("Quarterly", "two");

      const between = await start(unsearched);
      await between.store.updateOneByQuery({ id: changed }, { headline: "Turned" });
      const made = await between.make("Newcomer", "three");

      const back = await start(byHeadline);
      expect(await back.found("quarterly")).toEqual([kept]);
      expect(await back.found("turned")).toEqual([changed]);
      expect(await back.found("newcomer")).toEqual([made]);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("search releases")) describeDriver(kind);
