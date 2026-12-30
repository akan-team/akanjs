import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type FormPlan, formPlanOf, shrunkPlan } from "./formPlan.fixture";
import { FormApp } from "./formPlanApp.fixture";
import { foundPlans, unjudgedPlans } from "./formPlanFound.fixture";

let app: FormApp;
beforeAll(async () => {
  app = await FormApp.load();
});
afterAll(() => app.close());

describe("the forms of a model in a plan that once went wrong", () => {
  test.each(Object.entries(foundPlans))("%s", async (_, plan) => {
    expect(await app.faultOf(plan)).toBeNull();
  });
});

describe("the forms of a model in a plan whose editors are not judged yet", () => {
  test.each(Object.entries(unjudgedPlans))("%s", async (_, plan) => {
    const before = app.unjudged;
    expect(await app.faultOf(plan)).toBeNull();
    expect(app.unjudged - before).toBe(1);
  });
});

const fails = async (plan: FormPlan) => !!(await app.faultOf(plan));

describe("the forms of a model under random plans", () => {
  const first = Number(process.env.FORM_PLAN_SEED ?? 1);
  const count = Number(process.env.FORM_PLAN_RUNS ?? 200);
  test(`lose, send and show nothing amiss, whatever ${count} random plans do`, async () => {
    const faults: string[] = [];
    const before = app.unjudged;
    for (let seed = first; seed < first + count; seed++) {
      const fault = await app.faultOf(formPlanOf(seed));
      if (!fault) continue;
      const least = await shrunkPlan(formPlanOf(seed), fails);
      faults.push(`${seed}: ${await app.faultOf(least)}\n${JSON.stringify(least)}`);
    }
    expect(faults).toEqual([]);
    //? One in five gets no verdict: the editors open or miss a form as pages change, which is not judged yet.
    expect(app.unjudged - before).toBeLessThan(count / 3 + 5);
  }, 3_600_000);
});
