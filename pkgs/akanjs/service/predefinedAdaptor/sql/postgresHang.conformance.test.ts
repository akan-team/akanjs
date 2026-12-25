import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { TcpProxy } from "../../../test/tcpProxy";
import { DatabaseUnavailableError, type DatabaseUnavailableErrorCode } from "../../databaseUnavailableError";

const hangTimeoutMs = 1500;

const failureOf = async (work: Promise<unknown>) =>
  await work.then(
    () => null,
    (error: unknown) => error,
  );

describe.if(ConformanceEnv.has("postgres hang", "postgres"))("a Postgres that answers nothing", () => {
  let direct: SqlDriver;
  let driver: SqlDriver;
  let proxy: TcpProxy;

  const insert = async (title: string) =>
    await driver.database.getConnection().prepare(`INSERT INTO "probe" ("title") VALUES ($1)`).run(title);
  const read = async () => await driver.database.getConnection().prepare(`SELECT "title" FROM "probe"`).all();
  const stored = async () =>
    (await direct.database.getConnection().prepare(`SELECT "title" FROM "probe"`).all<{ title: string }>()).map(
      ({ title }) => title,
    );
  const isCode = (error: unknown, code: DatabaseUnavailableErrorCode) => DatabaseUnavailableError.is(error, code);
  const backWithin = async (ms: number) => {
    const from = performance.now();
    while (await failureOf(read())) await Bun.sleep(10);
    expect(performance.now() - from).toBeLessThan(ms);
  };

  beforeAll(async () => {
    direct = await ConformanceEnv.openSqlDriver("postgres");
    const { url } = direct.database.config as { url: string };
    const { hostname, port } = new URL(url);
    proxy = await TcpProxy.open({ host: hostname, port: Number(port || 5432) });
    driver = await direct.through(proxy.urlOf(url), { hangTimeoutMs });
    await direct.database
      .getConnection()
      .execute(`CREATE TABLE "probe" ("id" SERIAL PRIMARY KEY, "title" TEXT NOT NULL)`);
  });

  afterEach(async () => {
    await direct.database.getConnection().execute(`DELETE FROM "probe"`);
  });

  afterAll(async () => {
    await driver.close();
    await proxy.close();
    await direct.close();
  });

  test("ends what waits for it with a 503, refuses the next at once, and is found again when it answers", async () => {
    await Promise.all(Array.from({ length: 20 }, read));
    let entered!: () => void;
    const open = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let resume!: () => void;
    const paused = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let rest: unknown;
    const idling = failureOf(
      driver.database.transaction(async () => {
        await insert("first half");
        entered();
        await paused;
        rest = await failureOf(insert("second half"));
      }),
    );
    await open;
    proxy.freeze();
    const from = performance.now();
    const [reads, writes, transactions] = await Promise.all([
      Promise.all(Array.from({ length: 30 }, async () => failureOf(read()))),
      Promise.all([failureOf(insert("lost"))]),
      Promise.all([failureOf(driver.database.transaction(async () => await insert("lost as well"))), idling]),
    ]);
    const took = performance.now() - from;
    expect(took).toBeWithin(hangTimeoutMs * 0.8, hangTimeoutMs * 2);
    expect(reads.every((error) => isCode(error, "databaseUnreachable"))).toBe(true);
    expect(writes.every((error) => isCode(error, "databaseUnanswered"))).toBe(true);
    expect(transactions.every((error) => isCode(error, "databaseUnreachable"))).toBe(true);
    resume();
    await Bun.sleep(300);
    const trying = failureOf(read());
    const askedAt = performance.now();
    expect(isCode(await failureOf(read()), "databaseUnreachable")).toBe(true);
    expect(performance.now() - askedAt).toBeLessThan(hangTimeoutMs / 2);
    expect(isCode(rest, "databaseUnreachable")).toBe(true);
    proxy.thaw();
    expect(await trying).toBeNull();
    await backWithin(1000);
    await Bun.sleep(100);
    expect((await stored()).filter((title) => title !== "lost")).toEqual([]);
  }, 15_000);

  test("does not end a statement, or a wait for a lock, that takes longer than that while it answers logins", async () => {
    const slow = async () => await driver.database.getConnection().prepare(`SELECT pg_sleep(4)`).all();
    let waited: unknown = "not run";
    await driver.database.lockSchema(async () => {
      const waiting = failureOf(direct.database.lockSchema(async () => undefined));
      expect(await failureOf(slow())).toBeNull();
      void waiting.then((error) => {
        waited = error;
      });
    });
    await Bun.sleep(200);
    expect(waited).toBeNull();
  }, 15_000);

  test("answers when each connection is ended as soon as it is made", async () => {
    proxy.turnAway();
    await Bun.sleep(50);
    const from = performance.now();
    try {
      expect(isCode(await failureOf(read()), "databaseUnreachable")).toBe(true);
    } finally {
      proxy.turnAway(false);
    }
    expect(performance.now() - from).toBeLessThan(hangTimeoutMs * 2);
    await backWithin(1000);
  }, 15_000);
});
