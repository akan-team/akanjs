import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { LivePlan, PlanList, PlanRow } from "./livePlan.fixture";
import { openLivePlans } from "./livePlans.fixture";

const rowOf = (title: string): PlanRow => ({ shelf: "todo", title, score: 0, owner: "nobody" });
const listOf = (limit: number): PlanList => ({ slice: "inSpace", sort: "latest", limit });

describe("a list read again while its socket is silent", () => {
  let plans: Awaited<ReturnType<typeof openLivePlans>>;
  beforeAll(async () => {
    plans = await openLivePlans();
  }, 60_000);
  afterAll(async () => await plans?.close(), 30_000);

  test("keeps its count and last page when the socket is back and tells a removal the read had left out", async () => {
    const { PlanRun } = await import("./PlanRun.fixture");
    const plan: LivePlan = {
      model: "planNote",
      rows: { r0: rowOf("a"), r1: rowOf("b"), r2: rowOf("c"), r3: rowOf("d") },
      pages: [2, 20].map((limit) => ({ as: null, lag: 0, lists: [listOf(limit)] })),
      steps: [
        { page: 0, act: { do: "accept" }, waits: true, after: 100 },
        { page: 0, act: { do: "strand" }, waits: true, after: 20 },
        { page: 1, act: { do: "remove", row: "r0" }, waits: true, after: 60 },
        { page: 0, act: { do: "refresh", slice: "inSpace" }, waits: true, after: 60 },
      ],
    };
    expect(await new PlanRun(plans.servers, plan).fault({ patienceMs: 3_000 })).toBeNull();
  }, 60_000);
});
