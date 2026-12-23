import { describe, expect, test } from "bun:test";
import type { Sql } from "postgres";
import { DatabaseUnavailableError } from "../../../databaseUnavailableError";
import { PostgresPool } from "./postgresPool";

const failing = (code: string) => Object.assign(new Error(code), { code });

class FakeConnections {
  readonly opened: { name: string; ended: boolean; close: () => void }[] = [];

  poolOf(size: number) {
    return new PostgresPool({
      size,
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
