import type { LivePlan } from "./livePlan.fixture";
import { PlanDrawer } from "./PlanDrawer.fixture";
import type { PlanFault } from "./PlanJudge.fixture";
import { PlanRun } from "./PlanRun.fixture";
import type { PlanServer } from "./PlanServer.fixture";
import { PlanShrinker } from "./PlanShrinker.fixture";

export class PlanSeed {
  static readonly #mostTries = 250;
  /** Once for the seeds and once for the smallest plan, so that a fault is told before the test's own limit. */
  static readonly #mostMs = 300_000;
  //? When an answer comes is not in the seed, so a smaller plan gets several chances to fail.
  static readonly #chances = 3;

  static async run(servers: PlanServer[], seeds: number[]) {
    const parted: [seed: number, fault: PlanFault][] = [];
    const isOver = PlanSeed.#timer();
    for (const seed of seeds) {
      const fault = await PlanSeed.faultOf(servers, new PlanDrawer(seed).plan());
      if (fault) parted.push([seed, fault]);
      if (fault && isOver()) break;
    }
    const [first, ...others] = parted;
    if (!first) return;
    const also = others.map(([seed, { what }]) => `Seed ${seed} too: ${what}`);
    throw new Error(["", await PlanSeed.smallest(servers, ...first), ...also].join("\n"));
  }

  static async faultOf(servers: PlanServer[], plan: LivePlan, patienceMs?: number): Promise<PlanFault | null> {
    try {
      return await new PlanRun(servers, plan).fault({ patienceMs });
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      const said = error.message.replace(/\w*\d\w*/g, "…").slice(0, 80);
      return { what: `threw ${error.name}: ${said}`, stack: error.stack };
    }
  }

  static #timer() {
    const end = performance.now() + PlanSeed.#mostMs;
    return () => performance.now() > end;
  }

  static async smallest(servers: PlanServer[], seed: number, first: PlanFault) {
    let tries = 0;
    let last = first;
    const isOver = PlanSeed.#timer();
    const fails = async (plan: LivePlan) => {
      for (let chance = 0; chance < PlanSeed.#chances; chance++) {
        const fault = await PlanSeed.faultOf(servers, plan, 2_500);
        if (fault?.what !== first.what) continue;
        last = fault;
        return true;
      }
      return false;
    };
    const shrinker = new PlanShrinker(fails, () => ++tries > PlanSeed.#mostTries || isOver());
    const { model, rows, pages, steps } = await shrinker.smallest(new PlanDrawer(seed).plan());
    const { what, ...said } = last;
    const file = `./server/livePlans/livePlans${servers.length > 1 ? ".conformance" : ""}.test.ts`;
    return [
      `Seed ${seed}, ${model}: ${what}`,
      ...Object.entries(rows).map(([name, row]) => `  ${name.padEnd(13)} ${JSON.stringify(row)}`),
      ...pages.map((page, idx) => `  page ${idx}        ${JSON.stringify(page)}`),
      ...steps.map((step, idx) => `  step ${String(idx + 1).padEnd(8)} ${JSON.stringify(step)}`),
      ...Object.entries(said).map(([name, value]) => `  ${name.padEnd(13)} ${JSON.stringify(value)}`),
      `  Again         AKAN_TEST_SEEDS=${seed} bun test --isolate ${file}`,
    ].join("\n");
  }
}
