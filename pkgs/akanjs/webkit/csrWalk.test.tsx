import "../test/registerDom";
import { afterAll, beforeAll, describe, expect, jest, test } from "bun:test";
import { CsrWalker } from "./csrWalk.fixture";
import { foundWalks } from "./csrWalkFound.fixture";
import { shrunkFrom, type Walk, walkOf } from "./csrWalkPlan.fixture";

let walker: CsrWalker;
beforeAll(async () => {
  walker = await CsrWalker.load();
});
afterAll(async () => {
  await walker.close();
  jest.useRealTimers();
});

describe("the page stack in a walk that once went wrong", () => {
  test.each(Object.entries(foundWalks))("%s", async (_, walk) => {
    expect(await walker.faultOf(walk)).toBeNull();
  });
});

const fails = async (walk: Walk) => !!(await walker.faultOf(walk));

describe("the page stack under random plans", () => {
  const first = Number(process.env.CSR_MODEL_SEED ?? 1);
  const count = Number(process.env.CSR_MODEL_RUNS ?? 500);
  test(`ends where the last wish leads and goes back as it came, whatever ${count} random plans do`, async () => {
    const faults: string[] = [];
    for (let seed = first; seed < first + count; seed++) {
      const fault = await walker.faultOf(walkOf(seed));
      if (!fault) continue;
      const least = await shrunkFrom(walkOf(seed), fails);
      faults.push(`${seed}: ${await walker.faultOf(least)}\n${JSON.stringify(least)}`);
    }
    expect(faults).toEqual([]);
  }, 3_600_000);
});
