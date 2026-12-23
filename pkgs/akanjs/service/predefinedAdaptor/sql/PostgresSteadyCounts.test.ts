import { beforeEach, describe, expect, test } from "bun:test";
import { PostgresSteadyCounts } from "./PostgresSteadyCounts";

const sql = `SELECT count(*) AS "count" FROM "probe" WHERE "n" = ?`;

describe("PostgresSteadyCounts", () => {
  let now: string | null;
  let stored: number;
  let asked: string[];
  let counts: PostgresSteadyCounts;

  const count = async (n: unknown = 1) => (await counts.read(sql, [n], async () => ({ count: stored }))).count;

  beforeEach(async () => {
    now = "started 5:5:";
    stored = 3;
    asked = [];
    counts = new PostgresSteadyCounts(async (_sql, _params, at) => {
      asked.push(at);
      return { at: now, row: at === now ? null : JSON.stringify({ count: stored }) };
    }, 0);
    await count();
  });

  test("asks with the state its last answer was read in, and keeps that answer while the state holds", async () => {
    expect([await count(), await count(), await count(2)]).toEqual([3, 3, 3]);
    expect(asked).toEqual(["", "started 5:5:", ""]);
    [now, stored] = ["started 5:6:", 4];
    expect([await count(), await count()]).toEqual([4, 4]);
    expect(asked.slice(3)).toEqual(["started 5:5:", "started 5:6:"]);
  });

  test("keeps nothing a standby answered, nor anything past a closed connection", async () => {
    now = null;
    expect([await count(), await count()]).toEqual([3, 3]);
    expect(asked).toEqual(["", ""]);
    now = "started 5:5:";
    await count();
    counts.forget();
    await count();
    expect(asked.slice(2)).toEqual(["", ""]);
  });

  test("leaves a cheap count, and params that would share a key with another's, to a plain read", async () => {
    await count(Number.NaN);
    counts = new PostgresSteadyCounts(async () => {
      throw new Error("asked");
    }, Number.POSITIVE_INFINITY);
    expect([await count(), await count()]).toEqual([3, 3]);
    expect(asked).toEqual([]);
  });
});
