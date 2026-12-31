import { describe, expect, test } from "bun:test";
import type { Sql } from "postgres";
import { until } from "../../../../test/until";
import { DatabaseUnavailableError } from "../../../databaseUnavailableError";
import { PostgresPool } from "./postgresPool";

const failing = (code: string) => Object.assign(new Error(code), { code });

class FakeConnections {
  readonly told: string[] = [];
  readonly opened: { name: string; ended: boolean; close: () => void }[] = [];

  poolOf(size: number) {
    return new PostgresPool({
      size,
      onTrouble: (text) => void this.told.push(text),
      open: ({ onclose = () => undefined } = {}) => {
        const connection = { name: `c${this.opened.length}`, ended: false, close: () => onclose(0) };
        this.opened.push(connection);
        const end = async () => {
          connection.ended = true;
        };
        return { name: connection.name, end } as unknown as Sql;
      },
    });
  }
}

/** A statement that is taken at once and answered when told. */
const statement = (pool: PostgresPool, { alone = false } = {}) => {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const ran: { on: string | null; done: Promise<unknown>; answer: () => void; fail: (error: Error) => void } = {
    on: null,
    done: Promise.resolve(),
    answer: resolve,
    fail: reject,
  };
  ran.done = pool
    .run(
      async (sql, taken) => {
        ran.on = (sql as unknown as { name: string }).name;
        taken();
        await promise;
      },
      { alone },
    )
    .catch((error: unknown) => error);
  return ran;
};

describe("PostgresPool", () => {
  test("opens a connection only when none is idle, and past its size shares them in turn", async () => {
    const pool = new FakeConnections().poolOf(2);
    const first = statement(pool);
    first.answer();
    await first.done;
    const many = Array.from({ length: 5 }, () => statement(pool));
    expect(many.map(({ on }) => on)).toEqual(["c0", "c1", "c0", "c1", "c0"]);
  });

  test("gives a transaction a connection no later statement is sent on, and lets the others wait in order", async () => {
    const pool = new FakeConnections().poolOf(1);
    const transaction = statement(pool, { alone: true });
    const [second, third] = [statement(pool, { alone: true }), statement(pool)];
    await Bun.sleep(1);
    expect([transaction.on, second.on, third.on]).toEqual(["c0", null, null]);
    transaction.answer();
    await transaction.done;
    await Bun.sleep(1);
    expect([second.on, third.on]).toEqual(["c0", null]);
    second.answer();
    await second.done;
    await Bun.sleep(1);
    expect(third.on).toBe("c0");
  });

  test("throws a cut connection away and opens a new one", async () => {
    const connections = new FakeConnections();
    const pool = connections.poolOf(1);
    const cut = statement(pool);
    cut.fail(failing("CONNECTION_CLOSED"));
    expect(await cut.done).toMatchObject({ code: "CONNECTION_CLOSED" });
    expect(connections.opened[0]?.ended).toBe(true);
    expect(statement(pool).on).toBe("c1");
  });

  test("sends again what a connection never took before it was thrown away, and nothing it took", async () => {
    const connections = new FakeConnections();
    const pool = connections.poolOf(1);
    const sent: string[] = [];
    const unsent = pool.run(async (sql) => {
      const { name } = sql as unknown as { name: string };
      sent.push(name);
      if (name === "c0") {
        await Bun.sleep(5);
        throw failing("CONNECTION_DESTROYED");
      }
      return name;
    });
    const cut = statement(pool);
    cut.fail(failing("ECONNRESET"));
    await cut.done;
    expect(await unsent).toBe("c1");
    expect(sent).toEqual(["c0", "c1"]);
    const taken = statement(pool);
    taken.fail(failing("CONNECTION_DESTROYED"));
    expect(await taken.done).toMatchObject({ code: "CONNECTION_DESTROYED" });
  });

  test("uses the connections it has when Postgres gives out no more", async () => {
    const pool = new FakeConnections().poolOf(3);
    const first = statement(pool);
    const second = await pool.run(async (sql) => {
      const { name } = sql as unknown as { name: string };
      if (name !== "c0") throw failing("53300");
      return name;
    });
    expect(second).toBe("c0");
    first.answer();
    const alone = new FakeConnections().poolOf(3);
    const refused = await alone
      .run(async () => {
        throw failing("53300");
      })
      .catch((error: unknown) => error);
    expect(refused).toMatchObject({ code: "53300" });
  });

  test("refuses at once what waits for a connection when Postgres turns out to be away", async () => {
    const pool = new FakeConnections().poolOf(1);
    const { promise, reject } = Promise.withResolvers<void>();
    const trying = pool.run(async () => await promise, { alone: true }).catch((error: unknown) => error);
    const waiting = statement(pool);
    reject(failing("ECONNREFUSED"));
    await trying;
    expect(DatabaseUnavailableError.is(await waiting.done, "databaseUnreachable")).toBe(true);
    expect(waiting.on).toBeNull();
  });

  test("spreads those who waited for Postgres to come back over its connections, each no fuller than it may be", async () => {
    const connections = new FakeConnections();
    const pool = connections.poolOf(4);
    const away = pool
      .run(async () => {
        throw failing("ECONNREFUSED");
      })
      .catch((error: unknown) => error);
    expect(await away).toMatchObject({ code: "ECONNREFUSED" });
    await Bun.sleep(260);
    connections.opened.length = 0;
    const back = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    const running = new Map<string, number>();
    let most = 0;
    const work = async (sql: Sql, taken: () => void) => {
      const { name } = sql as unknown as { name: string };
      running.set(name, (running.get(name) ?? 0) + 1);
      most = Math.max(most, ...running.values());
      await back.promise;
      taken();
      await answer.promise;
      running.set(name, (running.get(name) ?? 0) - 1);
      return name;
    };
    const all = Array.from({ length: 1000 }, async () => await pool.run(work));
    await until(() => running.size > 0);
    expect([connections.opened.length, most]).toEqual([1, 1]);
    back.resolve();
    await until(() => connections.opened.length >= 4 && most >= 100);
    answer.resolve();
    expect(new Set(await Promise.all(all)).size).toBe(4);
    expect([connections.opened.length, most]).toEqual([4, 100]);
  });

  test("tells once that Postgres is away, however many it refuses, and once that it is back", async () => {
    const connections = new FakeConnections();
    const pool = connections.poolOf(2);
    const refused = async () => await pool.run(() => Promise.reject(failing("ECONNREFUSED"))).catch(() => undefined);
    for (let time = 0; time < 3; time++) await refused();
    expect(connections.told).toEqual([expect.stringMatching(/^Postgres cannot be reached: ECONNREFUSED\. /)]);
    await Bun.sleep(260);
    const found = statement(pool);
    found.answer();
    await found.done;
    expect(connections.told.slice(1)).toEqual([expect.stringMatching(/^Postgres is reached again after 0\.\d s$/)]);
  });

  test("says why Postgres is away, also where its name has several addresses", async () => {
    const connections = new FakeConnections();
    const none = ["connect ECONNREFUSED ::1:5432", "connect ECONNREFUSED 127.0.0.1:5432"].map(
      (text) => new Error(text),
    );
    const refusal = Object.assign(new AggregateError(none), { code: "ECONNREFUSED" });
    await connections
      .poolOf(1)
      .run(() => Promise.reject(refusal))
      .catch(() => undefined);
    expect(connections.told).toEqual([
      expect.stringContaining("reached: connect ECONNREFUSED ::1:5432, connect ECONNREFUSED 127.0.0.1:5432. "),
    ]);
  });

  test("refuses everything once it has ended", async () => {
    const pool = new FakeConnections().poolOf(1);
    const held = statement(pool, { alone: true });
    const waiting = statement(pool);
    await pool.end();
    expect(DatabaseUnavailableError.is(await waiting.done, "databaseUnreachable")).toBe(true);
    expect(DatabaseUnavailableError.is(await statement(pool).done, "databaseUnreachable")).toBe(true);
    held.answer();
    expect(await held.done).toBeUndefined();
  });
});
