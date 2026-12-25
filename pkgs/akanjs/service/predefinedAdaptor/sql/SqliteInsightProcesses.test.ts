import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { InsightQuery } from "../insightQuery";

const endless = `WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT count(*) AS n FROM n`;
const isRunning = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const until = async (holds: () => boolean, withinMs = 10_000) => {
  for (const end = performance.now() + withinMs; performance.now() < end; await Bun.sleep(5)) if (holds()) return;
  expect(holds()).toBe(true);
};

describe("SqliteInsightProcesses", () => {
  let driver: SqlDriver;
  let insight: InsightQuery;
  let spawn: ReturnType<typeof spyOn<typeof Bun, "spawn">>;
  const children = () => spawn.mock.results.map(({ value }) => value as Bun.Subprocess);
  const failureOf = async (sql: string, timeoutMs?: number) =>
    await insight.run(sql, { timeoutMs }).catch((error: unknown) => error);
  const read = async (sql: string) => {
    const session = await driver.database.openInsight?.();
    try {
      return await session?.read(sql, 10_000);
    } finally {
      await session?.close();
    }
  };

  beforeEach(async () => {
    driver = await ConformanceEnv.openSqlDriver("sqlite");
    await driver.database.getConnection().execute(`CREATE TABLE "visit" ("id" INTEGER, "note" TEXT)`);
    insight = new InsightQuery(driver.database);
    spawn = spyOn(Bun, "spawn");
  });
  afterEach(async () => {
    spawn.mockRestore();
    await driver.close();
  });

  test("ends an endless query at its limit, with reads and writes answered meanwhile", async () => {
    let ended = false;
    const at = performance.now();
    const stopped = failureOf(endless, 1_500).finally(() => {
      ended = true;
    });
    await until(() => spawn.mock.calls.length === 1);
    const connection = driver.database.getConnection();
    for (let id = 1; id <= 20; id++) {
      await connection.prepare(`INSERT INTO "visit" VALUES (?, 'x')`).run(id);
      await Bun.sleep(5);
    }
    expect(await connection.prepare(`SELECT count(*) AS n FROM "visit"`).get<{ n: number }>()).toEqual({ n: 20 });
    expect(ended).toBe(false);

    expect(await stopped).toMatchObject({ code: "insightTimeout", statusCode: 504 });
    expect(performance.now() - at).toBeGreaterThan(1_400);
    expect(children().map(({ pid }) => isRunning(pid))).toEqual([false]);
  });

  test("ends the query of a server that stops", async () => {
    const stopped = failureOf(endless);
    await until(() => spawn.mock.calls.length === 1);
    await driver.close();

    expect(children().map(({ pid }) => isRunning(pid))).toEqual([false]);
    expect(await stopped).toMatchObject({ code: "insightUnavailable", forwarded: false });
    expect(await failureOf("SELECT 1 AS one")).toBeInstanceOf(Error);
    driver = await ConformanceEnv.openSqlDriver("sqlite");
  });

  test("leaves no process behind a server that was killed", async () => {
    const { dir, remove } = await ConformanceEnv.tempDir("akan-insight-killed");
    const file = path.join(dir, "visits.db");
    const server = Bun.spawn(
      [process.execPath, path.join(import.meta.dir, "insightServer.fixture.ts"), file, endless],
      { stdout: "pipe", stderr: "inherit" },
    );
    const { value } = await server.stdout.getReader().read();
    const pid = Number(new TextDecoder().decode(value));
    // SQLite makes the file as it opens it, just before the query.
    await until(() => existsSync(file));
    expect(isRunning(pid)).toBe(true);

    server.kill("SIGKILL");
    await server.exited;
    await until(() => !isRunning(pid));
    await remove();
  });

  test("tells the process nothing through its command line or its environment", async () => {
    process.env.INSIGHT_TEST_SECRET = "hunter2";
    try {
      await insight.run(`SELECT 'mark-of-the-query' AS mark`);
    } finally {
      delete process.env.INSIGHT_TEST_SECRET;
    }
    const [command, options] = spawn.mock.calls[0] as unknown as [string[], { env: Record<string, string> }];
    expect(command.join(" ")).not.toContain("mark-of-the-query");
    expect(command.join(" ")).not.toContain("conformance.db");
    const allowed = ["BUN_BE_BUN", "SQLITE_TMPDIR", "SystemRoot", "TEMP", "TMP", "TMPDIR", "TZ"];
    expect(Object.keys(options.env).filter((key) => !allowed.includes(key))).toEqual([]);
  });

  test("answers every kind of value as SQLite does on the server's own thread", async () => {
    const values = `SELECT 9007199254740993 AS past, 9223372036854775807 AS most, 0.1 AS tenth, 9e999 AS endless,
      -9e999 AS negative, -0.0 AS zero, x'00ff10' AS bytes, x'' AS none, NULL AS "null", '' AS blank,
      '한글 🙂 "quoted" \\ ' || char(10, 0, 8232) AS note, 1 AS "a""b", 2 AS "bytes", 3 AS "number"`;
    using direct = new Database(":memory:");

    expect(await read(values)).toStrictEqual(direct.query(values).all() as Record<string, unknown>[]);
  });

  test("hands over a thousand wide rows whole", async () => {
    const { rows, truncated } = await insight.run(
      `WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 1200)
       SELECT x, printf('%.*c', 10000, 'w') || x AS wide FROM n`,
    );
    expect(truncated).toBe(true);
    expect(rows).toHaveLength(1000);
    expect(rows.every(({ x, wide }) => wide === `${"w".repeat(10_000)}${x}`)).toBe(true);
  });

  test("runs two at once: the third waits for its turn, within its own limit", async () => {
    const running = [failureOf(endless, 1_500), failureOf(endless, 1_500)];
    await until(() => spawn.mock.calls.length === 2);
    const next = insight.run("SELECT 3 AS n", { timeoutMs: 20_000 });

    expect(await failureOf("SELECT 4 AS n", 100)).toMatchObject({ code: "insightTimeout" });
    expect(spawn.mock.calls).toHaveLength(2);
    expect(await Promise.all(running)).toMatchObject([{ code: "insightTimeout" }, { code: "insightTimeout" }]);
    expect((await next).rows).toEqual([{ n: 3 }]);
    expect(spawn.mock.calls).toHaveLength(3);
  });

  test("without WAL ends before a write that waits for it gives up", async () => {
    await driver.close();
    driver = await ConformanceEnv.openSqlDriver("sqlite", { sqlite: { journalMode: "DELETE", busyTimeoutMs: 1_500 } });
    insight = new InsightQuery(driver.database);
    const connection = driver.database.getConnection();
    await connection.execute(`CREATE TABLE "visit" ("id" INTEGER, "note" TEXT)`);
    const asked = Promise.all([failureOf(endless), failureOf(endless)]);
    let isAnswered = false;
    void asked.then(() => {
      isAnswered = true;
    });
    let written = 0;
    //? Writes without a pause between them never let a query in to read.
    for (let waitedMs = 0; waitedMs < 100 && !isAnswered; await Bun.sleep(10)) {
      const at = performance.now();
      await connection.prepare(`INSERT INTO "visit" VALUES (?, 'x')`).run(written);
      written += 1;
      waitedMs = performance.now() - at;
    }

    expect(await asked).toMatchObject([{ code: "insightTimeout" }, { code: "insightTimeout" }]);
    expect(await connection.prepare(`SELECT count(*) AS n FROM "visit"`).get<{ n: number }>()).toEqual({ n: written });
  });

  test("answers what SQLite refuses about the statement as a 400 that says why", async () => {
    const refused = await failureOf(`SELECT "id", missing_column FROM "visit"`);

    expect(refused).toMatchObject({ code: "invalidInsightQuery", statusCode: 400, forwarded: true });
    expect((refused as Error).message).toBe("SQLite refused the insight query: no such column: missing_column");
  });

  test("answers a process that cannot start, or a file it cannot read, as a 500 that keeps the reason", async () => {
    spawn.mockImplementationOnce(() => {
      throw new Error("spawn /somewhere/bun ENOENT");
    });
    expect(await failureOf("SELECT 1 AS one")).toMatchObject({ code: "insightUnavailable", forwarded: false });
    spawn.mockImplementationOnce(((command: string[], options: object) =>
      spawn([command[0], "-e", "process.exit(3)"], options)) as unknown as typeof Bun.spawn);
    const died = await failureOf("SELECT 1 AS one");
    expect(died).toMatchObject({ code: "insightUnavailable" });
    expect((died as Error).message).toContain("ended with 3");
    expect((await insight.run("SELECT 1 AS one")).rows).toEqual([{ one: 1 }]);
  });
});
