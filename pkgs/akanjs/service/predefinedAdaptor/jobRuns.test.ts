import { describe, expect, test } from "bun:test";
import { JobRuns } from "./jobRuns";

describe("JobRuns.settle", () => {
  const running = () => {
    const runs = new JobRuns();
    const warned: string[] = [];
    const outcome = runs.outcomeOf({ id: "1", name: "bill", data: [], attemptsMade: 1 }, () => new Promise(() => {}));
    let ends = 0;
    const settle = (budgetMs: number) =>
      runs.settle(
        async () => {
          ends++;
          await outcome;
        },
        budgetMs,
        { warn: (line: string) => void warned.push(line) } as Parameters<JobRuns["settle"]>[2],
      );
    return { settle, outcome, warned, ends: () => ends };
  };

  test("takes a job back by the least time any call gave, whichever came first", async () => {
    for (const budgets of [
      [20_000, 200],
      [200, 20_000],
      [200, Number.POSITIVE_INFINITY],
    ]) {
      const { settle, outcome, warned, ends } = running();
      const since = performance.now();
      const settled = budgets.map(settle);
      expect(await outcome).toBe(JobRuns.takenBack);
      await Promise.all(settled);
      expect(performance.now() - since).toBeLessThan(1_000);
      expect({ ends: ends(), warned: warned.length }).toEqual({ ends: 1, warned: 1 });
    }
  });

  test("a call with no time left takes it back at once, and one after the end waits for nothing", async () => {
    const { settle, outcome } = running();
    await settle(0);
    expect(await outcome).toBe(JobRuns.takenBack);
    await settle(Number.POSITIVE_INFINITY);
  });
});
