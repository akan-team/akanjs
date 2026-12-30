import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { DrawnSeed } from "../../service/predefinedAdaptor/sql/drawn/DrawnSeed.fixture";
import { keptPlans } from "./keptPlans.fixture";
import { openLivePlans } from "./livePlans.fixture";

describe("pages with live lists over one server, whatever their people do", () => {
  let plans: Awaited<ReturnType<typeof openLivePlans>>;
  beforeAll(async () => {
    plans = await openLivePlans();
  }, 60_000);
  afterAll(async () => await plans?.close(), 30_000);

  for (const [when, plan] of Object.entries(keptPlans))
    test(`show it when ${when}`, async () => {
      expect(await plans.PlanSeed.faultOf(plans.servers, plan, 2_500)).toBeNull();
    }, 60_000);

  for (const seeds of DrawnSeed.groups("1-12", 50))
    test(`show what the server holds once all is quiet, for seeds ${seeds[0]} to ${seeds.at(-1)}`, async () => {
      await plans.PlanSeed.run(plans.servers, seeds);
    }, 1_200_000);
});
