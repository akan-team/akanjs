import { afterAll, beforeAll, describe, test } from "bun:test";
import { DrawnSeed } from "../../service/predefinedAdaptor/sql/drawn/DrawnSeed.fixture";
import { ConformanceEnv } from "../../test/conformance";
import { openLivePlans } from "./livePlans.fixture";

const redis = ConformanceEnv.has("live plans", "redis") ? ConformanceEnv.url("redis") : null;

if (redis)
  describe("pages with live lists over two servers of one database", () => {
    let plans: Awaited<ReturnType<typeof openLivePlans>>;
    beforeAll(async () => {
      plans = await openLivePlans({ redis });
    }, 60_000);
    afterAll(async () => await plans?.close(), 30_000);

    for (const seeds of DrawnSeed.groups("1-25", 50))
      test(`show what the servers hold once all is quiet, for seeds ${seeds[0]} to ${seeds.at(-1)}`, async () => {
        await plans.PlanSeed.run(plans.servers, seeds);
      }, 1_200_000);
  });
