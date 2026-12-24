import { afterEach, describe, expect, test } from "bun:test";
import type { Sql } from "postgres";
import { PostgresLine } from "./postgresLine";
import { PostgresPool } from "./postgresPool";
import { PostgresStrays } from "./postgresStrays";

const straying = (resting: () => Map<number, string> | null, pid: number | null = 7) => {
  const line = new PostgresLine();
  line.on({ pid });
  line.sent();
  const seen = { asked: 0, lost: 0 };
  const strays = new PostgresStrays({
    lines: () => [line],
    resting: async () => {
      seen.asked++;
      return resting();
    },
    onLost: () => {
      seen.lost++;
    },
  });
  const steps = async (count: number) => {
    for (let i = 0; i < count; i++) {
      strays.step();
      await Bun.sleep(0);
    }
  };
  return { line, seen, steps };
};

describe("PostgresStrays", () => {
  test("calls a connection lost when its process rests, unchanged, the second time it is asked about", async () => {
    const { seen, steps } = straying(() => new Map([[7, "idle at 1"]]));
    await steps(5);
    expect(seen).toEqual({ asked: 1, lost: 0 });
    await steps(5);
    expect(seen).toEqual({ asked: 2, lost: 1 });
  });

  test("leaves a process that works, one that rests anew each time, and what cannot be told", async () => {
    const working = straying(() => new Map());
    let at = 0;
    const changing = straying(() => new Map([[7, `idle at ${at++}`]]));
    const untold = straying(() => null);
    const nameless = straying(() => new Map([[7, "idle at 1"]]), null);
    for (const { seen, steps } of [working, changing, untold, nameless]) {
      await steps(20);
      expect(seen.lost).toBe(0);
    }
    expect(nameless.seen.asked).toBe(0);
  });

  test("starts over with every answer, and asks nothing about a transaction that waits for its caller", async () => {
    const { line, seen, steps } = straying(() => new Map([[7, "idle at 1"]]));
    await steps(6);
    line.heard();
    line.sent();
    await steps(6);
    expect(seen).toEqual({ asked: 2, lost: 0 });
    line.heard();
    await steps(20);
    expect(seen).toEqual({ asked: 2, lost: 0 });
  });
});

describe("PostgresPool with connections that rested", () => {
  const { restMs } = PostgresLine;
  const { checkMs } = PostgresPool;
  afterEach(() => {
    Object.assign(PostgresLine, { restMs });
    Object.assign(PostgresPool, { checkMs });
  });

  const open = (size: number, answers: (name: string) => boolean) => {
    const opened: string[] = [];
    const pool = new PostgresPool({
      size,
      open: () => {
        const name = `c${opened.length}`;
        opened.push(name);
        const unsafe = async () => (answers(name) ? [] : await new Promise<never>(() => undefined));
        return { name, unsafe, end: async () => undefined } as unknown as Sql;
      },
    });
    const ask = async (ms = 0) =>
      await pool.run(async (sql, taken) => {
        taken();
        await Bun.sleep(ms);
        return (sql as unknown as { name: string }).name;
      });
    return { opened, ask };
  };

  test("asks one of them before it sends anything, and throws all of them away when it does not answer", async () => {
    PostgresLine.restMs = 30;
    PostgresPool.checkMs = 50;
    const { ask, opened } = open(3, (name) => Number(name.slice(1)) > 2);
    expect(await Promise.all([ask(5), ask(5), ask(5)])).toEqual(["c0", "c1", "c2"]);
    await Bun.sleep(50);
    const from = performance.now();
    expect(await Promise.all([ask(), ask()])).toSatisfy((names) => names.every((name) => Number(name.slice(1)) > 2));
    expect(performance.now() - from).toBeLessThan(150);
    expect(opened.length).toBeGreaterThan(3);
  });

  test("keeps the one that answers, and asks nothing of one in use", async () => {
    PostgresLine.restMs = 30;
    let asked = 0;
    const { ask, opened } = open(1, () => {
      asked++;
      return true;
    });
    await ask();
    await ask();
    expect(asked).toBe(0);
    await Bun.sleep(50);
    expect(await ask()).toBe("c0");
    expect(asked).toBe(1);
    expect(opened).toEqual(["c0"]);
  });
});
