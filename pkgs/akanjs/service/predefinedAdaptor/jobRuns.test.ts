import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { until } from "../../test/until";
import { DatabaseAway } from "./databaseAway";
import { JobRuns } from "./jobRuns";

describe("a job whose turn comes while the database is away", () => {
  const job = { id: "1", name: "bill", data: [], attemptsMade: 1 };
  const goAway = () => {
    let isAway = true;
    let asked = 0;
    const unwatch = DatabaseAway.watch({
      get isDoubted() {
        return isAway;
      },
      answers: async () => {
        asked++;
        return !isAway;
      },
    });
    const comeBack = () => {
      isAway = false;
    };
    return { unwatch, comeBack, asked: () => asked };
  };

  beforeEach(() => {
    DatabaseAway.askEveryMs = 10;
  });
  afterEach(() => {
    DatabaseAway.askEveryMs = 500;
  });

  test("starts once the database answers", async () => {
    const { unwatch, comeBack, asked } = goAway();
    const ran: string[] = [];
    const outcome = new JobRuns().outcomeOf(job, async () => {
      ran.push("ran");
      return "done";
    });
    await until(() => asked() > 2);
    expect(ran).toEqual([]);
    comeBack();
    expect(await outcome).toBe("done");
    unwatch();
  });

  test("goes back to the queue when the server stops meanwhile, and never starts", async () => {
    const { unwatch } = goAway();
    const runs = new JobRuns();
    const ran: string[] = [];
    const outcome = runs.outcomeOf(job, async () => void ran.push("ran"));
    await runs.settle(async () => await outcome, 20_000, { warn: () => undefined });
    expect(await outcome).toBe(JobRuns.takenBack);
    expect(ran).toEqual([]);
    unwatch();
  });
});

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
      expect(performance.now() - since).toBeLessThan(10_000);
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
