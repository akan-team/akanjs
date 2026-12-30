import type { LivePlan, PlanList, PlanStep } from "./livePlan.fixture";

const without = <Item>(items: readonly Item[]): Item[][] => {
  const shorter: Item[][] = [];
  for (let size = items.length; size >= 1; size = Math.floor(size / 2))
    for (let at = 0; at < items.length; at += size) shorter.push(items.toSpliced(at, size));
  return shorter;
};
const eachOf = <Item>(items: readonly Item[], smaller: (item: Item) => Item[]): Item[][] =>
  items.flatMap((item, idx) => smaller(item).map((less) => items.with(idx, less)));

/** Takes one thing after another away from a plan, for as long as it goes on ending in the same fault. */
export class PlanShrinker {
  readonly #fails: (plan: LivePlan) => Promise<boolean>;
  readonly #isOver: () => boolean;

  constructor(fails: (plan: LivePlan) => Promise<boolean>, isOver: () => boolean) {
    this.#fails = fails;
    this.#isOver = isOver;
  }

  async smallest(plan: LivePlan): Promise<LivePlan> {
    for (const smaller of PlanShrinker.#plans(plan)) {
      if (this.#isOver()) return plan;
      if (await this.#fails(smaller)) return await this.smallest(smaller);
    }
    return plan;
  }

  static *#plans(plan: LivePlan): Generator<LivePlan> {
    const { model, rows, pages, steps } = plan;
    for (const less of without(steps)) yield { ...plan, steps: less };
    for (const [idx] of pages.entries()) if (pages.length > 1) yield PlanShrinker.#withoutPage(plan, idx);
    for (const less of eachOf(pages, (page) => without(page.lists).map((lists) => ({ ...page, lists }))))
      yield { ...plan, pages: less };
    for (const less of without(Object.entries(rows))) yield { ...plan, rows: Object.fromEntries(less) };
    if (model !== "planNote") yield { ...plan, model: "planNote" };
    for (const less of eachOf(pages, (page) => [
      ...(page.lag ? [{ ...page, lag: 0 }] : []),
      ...(page.tardy ? [{ ...page, tardy: undefined }] : []),
      ...(page.commit ? [{ ...page, commit: undefined }] : []),
      ...(page.as ? [{ ...page, as: null }] : []),
      ...eachOf(page.lists, PlanShrinker.#lists).map((lists) => ({ ...page, lists })),
    ]))
      yield { ...plan, pages: less };
    for (const less of eachOf(steps, PlanShrinker.#steps)) yield { ...plan, steps: less };
  }

  static #withoutPage(plan: LivePlan, gone: number): LivePlan {
    const steps = plan.steps
      .filter(({ page }) => page !== gone)
      .map((step) => (step.page !== undefined && step.page > gone ? { ...step, page: step.page - 1 } : step));
    return { ...plan, pages: plan.pages.toSpliced(gone, 1), steps };
  }

  static #lists({ page, isServed, ...list }: PlanList): PlanList[] {
    return [...(page ? [{ ...list, isServed }] : []), ...(isServed ? [{ ...list, page }] : [])];
  }

  //? A step that waits says more than one that does not, so waiting is what a smaller plan has.
  static #steps(step: PlanStep): PlanStep[] {
    const { after, ...rest } = step;
    return [
      ...(after ? [rest] : []),
      ...(step.page !== undefined && !step.waits ? [{ ...step, waits: true as const }] : []),
    ];
  }
}
