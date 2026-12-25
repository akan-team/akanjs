import { describe, expect, test } from "bun:test";
import { PostgresWaits } from "./PostgresWaits";

/** What Postgres would tell of `first` and of those reached from it. */
const reading = async (
  first: number,
  seen: Record<number, { by?: number[]; under?: number; wants?: boolean; state?: string }>,
  { isBound = false } = {},
) =>
  await PostgresWaits.ofWorker(
    async () =>
      Object.entries(seen).map(([pid, { by = [], under, wants = false, state = "active" }]) => ({
        pid: Number(pid),
        by: by.join(","),
        application: "app",
        state,
        seconds: 12,
        under: under ? String(under) : null,
        wants,
        indexing: !!under,
        first: Number(pid) === first,
        any: true,
      })),
    { holder: 1, id: "a", isBound },
    "1",
  );

const holding = { state: "idle in transaction" };

describe("PostgresWaits", () => {
  test("sees no circle while the work waits for a report, and names the report", async () => {
    const waits = await reading(2, { 2: { under: 1, by: [3] }, 3: holding });
    expect([waits.isHeldUp, waits.isCircle]).toEqual([true, false]);
    expect(waits.told).toBe("process 3 of Postgres (app, idle in transaction for 12 s)");
  });

  test("sees the circle that Postgres does not, between one process with the lock and another that builds", async () => {
    const waits = await reading(2, { 2: { under: 1, by: [3] }, 3: { by: [1], wants: true } });
    expect(waits.isCircle).toBe(true);
  });

  test("sees none when the work waits for the connection with its lock, unless only this work keeps that", async () => {
    const waits = await reading(2, { 1: {}, 2: { under: 1, by: [1] } });
    expect([waits.isHeldUp, waits.isCircle]).toEqual([true, false]);
    const bound = await reading(2, { 1: holding, 2: { under: 1, by: [1] } }, { isBound: true });
    expect([bound.isCircle, bound.isWanted, bound.isOwnLock]).toEqual([true, false, true]);
  });

  test("tells two builds that wait for each other from one that waits for its own lock", async () => {
    const waits = await reading(2, { 2: { under: 1, by: [3] }, 3: { by: [2] } }, { isBound: true });
    expect([waits.isCircle, waits.isWanted, waits.isOwnLock]).toEqual([true, false, false]);
  });

  test("sees a circle that goes through the lock and the build of another server", async () => {
    const waits = await reading(2, {
      2: { under: 1, by: [3] },
      3: { by: [4] },
      4: holding,
      5: { under: 4, by: [6] },
      6: { by: [1], wants: true },
    });
    expect(waits.isCircle).toBe(true);
  });

  test("does not take a circle of others for its own, and names them", async () => {
    const waits = await reading(2, { 2: { under: 1, by: [3] }, 3: { by: [4] }, 4: { by: [3] } });
    expect([waits.isHeldUp, waits.isCircle]).toEqual([true, false]);
    expect(waits.told).toBe("processes 2, 3, 4 of Postgres, of which each waits for another");
  });

  test("names the one that builds where another holds the lock for it, and nobody who holds nothing up", async () => {
    const waits = await reading(4, { 4: holding, 5: { under: 4 } });
    expect([waits.isHeldUp, waits.isIdle]).toEqual([false, false]);
    expect(waits.told).toBe("process 5 of Postgres (app, working on an index for 12 s)");
  });
});
