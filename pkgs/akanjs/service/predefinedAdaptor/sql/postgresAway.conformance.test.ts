import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { TcpProxy } from "../../../test/tcpProxy";
import { DatabaseUnavailableError } from "../../databaseUnavailableError";
import type { PostgresDatabase } from "../database.adaptor";
import { PostgresWaves } from "./driver/postgresWaves";

const failureOf = async (work: Promise<unknown>) =>
  await work.then(
    () => null,
    (error: unknown) => error,
  );

describe.if(ConformanceEnv.has("postgres away", "postgres"))("a Postgres that goes away", () => {
  let direct: SqlDriver;
  let driver: SqlDriver;
  let database: PostgresDatabase;
  let proxy: TcpProxy;
  const uncaught: unknown[] = [];
  const onUncaught = (error: unknown) => void uncaught.push(error);

  const insert = async (title: string, on: PostgresDatabase = database) =>
    await on.getConnection().prepare(`INSERT INTO "probe" ("title") VALUES ($1)`).run(title);
  /** Refuses connections, and returns once the pool has been refused one: what it met first was a connection cut. */
  const goAway = async () => {
    await proxy.refuse();
    while (!/ECONNREFUSED/.test(String(await failureOf(read())))) await Bun.sleep(1);
  };
  const read = async () => await database.getConnection().prepare(`SELECT "title" FROM "probe"`).all();
  const stored = async () =>
    (
      await direct.database
        .getConnection()
        .prepare(`SELECT "title" FROM "probe" ORDER BY "id"`)
        .all<{ title: string }>()
    ).map(({ title }) => title);

  beforeAll(async () => {
    process.on("uncaughtException", onUncaught);
    direct = await ConformanceEnv.openSqlDriver("postgres");
    const { url } = direct.database.config as { url: string };
    const { hostname, port } = new URL(url);
    proxy = await TcpProxy.open({ host: hostname, port: Number(port || 5432) });
    driver = await direct.through(proxy.urlOf(url));
    database = driver.database as PostgresDatabase;
    await database.getConnection().execute(`CREATE TABLE "probe" ("id" SERIAL PRIMARY KEY, "title" TEXT NOT NULL)`);
  });

  afterEach(async () => {
    await direct.database.getConnection().execute(`DELETE FROM "probe"`);
    expect(uncaught.splice(0)).toEqual([]);
  });

  afterAll(async () => {
    await driver.close();
    await proxy.close();
    await direct.close();
    process.off("uncaughtException", onUncaught);
  });

  test("is a 503 that says when to ask again while it refuses connections, at once for however many ask", async () => {
    await proxy.refuse();
    try {
      await failureOf(read());
      const askedAt = performance.now();
      const refused = await Promise.all(
        Array.from({ length: 200 }, async (_, idx) =>
          failureOf(idx % 3 ? read() : idx % 2 ? insert("refused") : database.transaction(() => insert("refused"))),
        ),
      );
      expect(performance.now() - askedAt).toBeLessThan(1000);
      for (const error of refused) {
        expect(DatabaseUnavailableError.is(error, "databaseUnreachable")).toBe(true);
        expect(error).toMatchObject({ statusCode: 503, data: { seconds: 1 } });
      }
      await Bun.sleep(3000);
      await failureOf(read());
    } finally {
      await proxy.accept();
    }
    const backAt = performance.now();
    while (await failureOf(insert("back"))) await Bun.sleep(10);
    expect(performance.now() - backAt).toBeLessThan(1000);
    expect(await stored()).toEqual(["back"]);
  });

  test("answers all a page reads together at the first load after it is back", async () => {
    const page = async () =>
      await Promise.all([
        read(),
        database.getConnection().prepare(`SELECT count(*)::int AS "count" FROM "probe"`).all<{ count: number }>(),
        database.transaction(read),
      ]);
    await insert("listed");
    try {
      await goAway();
      expect(DatabaseUnavailableError.is(await failureOf(page()), "databaseUnreachable")).toBe(true);
    } finally {
      await proxy.accept();
    }
    await Bun.sleep(300);
    expect(await page()).toEqual([[{ title: "listed" }], [{ count: 1 }], [{ title: "listed" }]]);
  });

  test("refuses at once while a try at a host that says nothing is under way", async () => {
    await goAway();
    await proxy.accept();
    proxy.freeze();
    try {
      await Bun.sleep(300);
      const trying = failureOf(read());
      const waits: number[] = [];
      for (let left = 40; left > 0; left--) {
        const askedAt = performance.now();
        expect(DatabaseUnavailableError.is(await failureOf(read()), "databaseUnreachable")).toBe(true);
        waits.push(performance.now() - askedAt);
        await Bun.sleep(10);
      }
      expect(waits[0]).toBeLessThan(400);
      expect(Math.max(...waits.slice(1))).toBeLessThan(100);
      proxy.thaw();
      await trying;
    } finally {
      proxy.thaw();
    }
    while (await failureOf(read())) await Bun.sleep(10);
  });

  test("ends a transaction whose connection is cut, and stores nothing its work goes on to write", async () => {
    let goOn!: () => void;
    const paused = new Promise<void>((resolve) => {
      goOn = resolve;
    });
    let rest: unknown;
    const failure = failureOf(
      database.transaction(async () => {
        await insert("first half");
        await paused;
        rest = await failureOf(insert("second half"));
        await insert("third half");
      }),
    );
    await Bun.sleep(100);
    proxy.cut();
    expect(DatabaseUnavailableError.is(await failure, "databaseUnreachable")).toBe(true);
    await insert("another caller");
    goOn();
    await Bun.sleep(100);
    expect(DatabaseUnavailableError.is(rest, "databaseUnreachable")).toBe(true);
    expect(await stored()).toEqual(["another caller"]);
  });

  test("does not end the process when a statement of the transaction was in flight and its failure was swallowed", async () => {
    const failure = failureOf(
      database.transaction(async () => {
        await insert("before");
        await failureOf(database.getConnection().execute(`SELECT pg_sleep(5)`));
        await failureOf(insert("after"));
      }),
    );
    await Bun.sleep(100);
    proxy.cut();
    expect(DatabaseUnavailableError.is(await failure, "databaseUnreachable")).toBe(true);
    await Bun.sleep(50);
    expect(await stored()).toEqual([]);
    //? Postgres sees the cut only once the sleep is over, and an index build waits for the transaction until then.
    await direct.database
      .getConnection()
      .execute(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND query LIKE '%pg_sleep(5)%'`,
      );
  });

  test("does not end the process when the cut leaves one of many statements unanswered and others waiting for it", async () => {
    const outcomes: unknown[] = [];
    const failure = failureOf(
      database.transaction(async () => {
        await insert("warmed");
        const asked = [
          ...Array.from({ length: PostgresWaves.size - 1 }, async (_, idx) => insert(`sent ${idx}`)),
          (async () => await database.getConnection().execute(`SELECT pg_sleep(5)`))(),
          ...Array.from({ length: 20 }, async (_, idx) => insert(`waits ${idx}`)),
        ];
        outcomes.push(...(await Promise.all(asked.map(failureOf))));
      }),
    );
    await Bun.sleep(300);
    proxy.cut();
    expect(DatabaseUnavailableError.is(await failure, "databaseUnreachable")).toBe(true);
    await Bun.sleep(100);
    expect(uncaught).toEqual([]);
    expect(await stored()).toEqual([]);
    await direct.database
      .getConnection()
      .execute(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND query LIKE '%pg_sleep(5)%'`,
      );
  });

  test("tells a write whose answer never came apart from one that was never sent", async () => {
    const sleeping = database.getConnection().prepare(`INSERT INTO "probe" ("title") SELECT 'slow' FROM pg_sleep(1)`);
    const writing = failureOf(sleeping.run());
    const reading = failureOf(database.getConnection().prepare(`SELECT pg_sleep(1)`).all());
    await Bun.sleep(100);
    proxy.cut();
    const unanswered = await writing;
    expect(DatabaseUnavailableError.is(unanswered, "databaseUnanswered")).toBe(true);
    expect((unanswered as DatabaseUnavailableError).data).toEqual({});
    expect(DatabaseUnavailableError.is(await reading, "databaseUnreachable")).toBe(true);
    await Bun.sleep(1200);
  });

  test("leaves an index build that lost its connection, and builds it when asked again", async () => {
    const build = {
      name: "probe_title_idx",
      next: "probe_title_idx_next",
      create: (name: string) => `CREATE INDEX CONCURRENTLY IF NOT EXISTS "${name}" ON "probe" ("title")`,
      replace: false,
    };
    await direct.database.transaction(async () => {
      await insert("holds the build", direct.database as PostgresDatabase);
      const failure = failureOf(database.buildIndexConcurrently(build));
      await Bun.sleep(200);
      proxy.cut();
      expect(DatabaseUnavailableError.is(await failure, "databaseUnreachable")).toBe(true);
    });
    await Promise.all(Array.from({ length: 20 }, read));
    await database.buildIndexConcurrently(build);
    expect(await database.hasValidIndex(build.name)).toBe(true);
  });

  test("is served by the connections it has when Postgres gives out no more", async () => {
    const admin = direct.database.getConnection();
    const { count, user } = (await admin
      .prepare(
        `SELECT count(*)::int AS "count", current_user AS "user" FROM pg_stat_activity WHERE usename = current_user`,
      )
      .get<{ count: number; user: string }>()) as { count: number; user: string };
    const role = `akan_few_${process.pid}`;
    await admin.execute(`CREATE ROLE "${role}" LOGIN PASSWORD 'few' CONNECTION LIMIT 2`);
    expect(count).toBeGreaterThan(0);
    try {
      await admin.execute(`GRANT "${user}" TO "${role}"`);
      const url = new URL((direct.database.config as { url: string }).url);
      url.username = role;
      url.password = "few";
      const few = await direct.through(url.toString());
      try {
        const answers = await Promise.all(
          Array.from({ length: 60 }, async () =>
            failureOf(few.database.getConnection().prepare(`SELECT pg_sleep(0.02)`).all()),
          ),
        );
        expect(answers.filter(Boolean)).toEqual([]);
      } finally {
        await few.close();
      }
    } finally {
      await admin.execute(`REVOKE "${user}" FROM "${role}"`);
      await admin.execute(`DROP ROLE "${role}"`);
    }
  });

  test("builds indexes on fresh connections when the URL turns `fetch_types` off", async () => {
    const url = new URL((direct.database.config as { url: string }).url);
    url.searchParams.set("fetch_types", "false");
    const bare = await direct.through(url.toString());
    try {
      const names = ["probe_a_idx", "probe_b_idx", "probe_c_idx"];
      await Promise.all(
        names.map(async (name) =>
          (bare.database as PostgresDatabase).buildIndexConcurrently({
            name,
            next: `${name}_next`,
            create: (index: string) => `CREATE INDEX IF NOT EXISTS "${index}" ON "probe" ("title")`,
            replace: false,
          }),
        ),
      );
      for (const name of names) expect(await (direct.database as PostgresDatabase).hasValidIndex(name)).toBe(true);
    } finally {
      await bare.close();
    }
  });
});
