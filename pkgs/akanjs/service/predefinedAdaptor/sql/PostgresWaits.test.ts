import { describe, expect, test } from "bun:test";
import { PostgresWaits } from "./PostgresWaits";

/** What Postgres would tell of `first` and of those reached from it. */
const reading = async (first: number, seen: Record<number, { by?: number[]; under?: number; state?: string }>) =>
  await PostgresWaits.ofHolder(
    async () =>
      Object.entries(seen).map(([pid, { by = [], under, state = "active" }]) => ({
        pid: Number(pid),
        by: by.join(","),
        application: "app",
        state,
        seconds: 12,
        under: under ? String(under) : null,
        indexing: !!under,
        first: Number(pid) === first,
        any: true,
      })),
    first,
  );

const holding = { state: "idle in transaction" };

describe("PostgresWaits", () => {
  test("sees no circle while the work waits for a report, and names the report", async () => {
    const waits = await reading(1, { 1: holding, 2: { under: 1, by: [3] }, 3: holding });
    expect([waits.isHeldUp, waits.isCircle]).toEqual([true, false]);
    expect(waits.told).toBe("process 3 of Postgres (app, idle in transaction for 12 s)");
  });

  test("sees the circle that Postgres does not, between one process with the lock and another that builds", async () => {
    const waits = await reading(1, { 1: holding, 2: { under: 1, by: [3] }, 3: { by: [1] } });
    expect(waits.isCircle).toBe(true);
  });

  test("sees a circle that goes through the lock and the build of another server", async () => {
    const waits = await reading(1, {
      1: holding,
      2: { under: 1, by: [3] },
      3: { by: [4] },
      4: holding,
      5: { under: 4, by: [6] },
      6: { by: [1] },
    });
    expect(waits.isCircle).toBe(true);
  });

  test("does not take a circle of others for its own, and names them", async () => {
    const waits = await reading(1, { 1: holding, 2: { under: 1, by: [3] }, 3: { by: [4] }, 4: { by: [3] } });
    expect([waits.isHeldUp, waits.isCircle]).toEqual([true, false]);
    expect(waits.told).toBe("processes 1, 2, 3, 4 of Postgres, of which each waits for another");
  });

  test("names the one that builds where another holds the lock for it, and nobody who holds nothing up", async () => {
    const waits = await reading(4, { 4: holding, 5: { under: 4 } });
    expect([waits.isHeldUp, waits.isIdle]).toEqual([false, false]);
    expect(waits.told).toBe("process 5 of Postgres (app, working on an index for 12 s)");
  });
});
