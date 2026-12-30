import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { useFakeClock } from "../../test/fakeClock.fixture";
import { type JobPlan, jobPlanOf, shrunkFrom } from "./solidJobPlan.fixture";
import { SolidJobPlayer } from "./solidJobPlayer.fixture";

useFakeClock();

let player: SolidJobPlayer;
beforeAll(() => {
  player = new SolidJobPlayer();
});
afterAll(() => player.close());

/** Each once broke a promise of the queue; the least plan that did. */
const foundPlans: Record<string, JobPlan> = {
  "a job whose server was killed reaches onFailed beside a server that is never idle": {
    queues: [1],
    servers: 2,
    moves: [
      { after: 0, does: "add", server: 1, queue: 0, jobs: [{ runs: [{ ms: 95_000 }] }, { runs: [{ ms: 25_000 }] }] },
      { after: 10_000, does: "kill", server: 0 },
    ],
  },
  "a job that another queues as the second lane finds nothing left starts there at once": {
    queues: [2],
    servers: 1,
    moves: [
      {
        after: 0,
        does: "add",
        server: 0,
        queue: 0,
        jobs: [{ runs: [{ ms: 1_000, adds: { runs: [{ ms: 0 }] }, ticks: 1 }] }],
      },
    ],
  },
};

describe("the SQLite queue in a plan that once went wrong", () => {
  test.each(Object.entries(foundPlans))("%s", async (_, plan) => {
    expect(await player.faultsOf(plan)).toEqual([]);
  });
});

const fails = async (plan: JobPlan) => (await player.faultsOf(plan)).length > 0;

describe("the SQLite queue under random plans", () => {
  const first = Number(process.env.JOB_PLAN_SEED ?? 1);
  const count = Number(process.env.JOB_PLAN_RUNS ?? 100);
  test(`loses no job, runs none twice at once and leaves none waiting, whatever ${count} random plans do`, async () => {
    const faults: string[] = [];
    for (let seed = first; seed < first + count; seed++) {
      if (!(await fails(jobPlanOf(seed)))) continue;
      const least = await shrunkFrom(jobPlanOf(seed), fails);
      faults.push(`${seed}: ${(await player.faultsOf(least)).join("; ")}\n${JSON.stringify(least)}`);
    }
    expect(faults).toEqual([]);
  }, 3_600_000);
});
