import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { until } from "../../test/until";
import type { LivePlan, PlanRow } from "./livePlan.fixture";
import { openLivePlans } from "./livePlans.fixture";

const rowOf = (title: string): PlanRow => ({ shelf: "todo", title, score: 0, owner: "nobody" });

describe("a list whose pages were turned, and whose room has been quiet since", () => {
  let plans: Awaited<ReturnType<typeof openLivePlans>>;
  beforeAll(async () => {
    plans = await openLivePlans();
  }, 60_000);
  afterAll(async () => await plans?.close(), 30_000);

  test("is not read again each time its socket is cut, as the server can tell what was missed", async () => {
    const { PlanPage, PlanReader } = await import("./PlanPage.fixture");
    const [{ origin, port }] = plans.servers;
    const reader = new PlanReader("planNote", origin);
    const ids = new Map<string, string>();
    for (const name of ["a", "b", "c", "d"]) ids.set(name, await reader.create(rowOf(name), "quiet"));
    const plan: LivePlan = {
      model: "planNote",
      rows: {},
      pages: [2, 20].map((limit) => ({ as: null, lag: 0, lists: [{ slice: "inSpace", sort: "latest", limit }] })),
      steps: [],
    };
    const other = await PlanPage.open(plan, 1, port, "quiet", ids);
    await until(() => other.isInRooms, 5_000, 5);
    const page = await PlanPage.open(plan, 0, port, "quiet", ids);
    await until(() => page.isInRooms, 5_000, 5);
    await page.act({ do: "turn", slice: "inSpace", to: 2 });
    await page.act({ do: "turn", slice: "inSpace", to: 1 });
    await Bun.sleep(100);
    page.line.forget();
    for (let cut = 1; cut <= 3; cut += 1) {
      page.line.cut();
      await until(() => page.line.sockets === cut && page.isInRooms, 5_000, 5);
      await Bun.sleep(150);
    }
    expect(page.line.reads.map(({ path }) => path)).toEqual([]);
    await page.close();
    await other.close();
  }, 60_000);
});
