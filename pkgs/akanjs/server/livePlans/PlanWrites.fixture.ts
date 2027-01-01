import type { LivePlan, PlanAct, PlanList } from "./livePlan.fixture";
import { PlanReads } from "./PlanReads.fixture";

type Writing = Extract<PlanAct, { data: unknown }>;

/** What the writes of a plan may do to a page that is not read again for them. */
export class PlanWrites {
  readonly #acts: PlanAct[];
  readonly #writings: Writing[];
  readonly #rows: LivePlan["rows"];
  readonly #ids: Map<string, string>;

  constructor({ rows, steps }: LivePlan, ids: Map<string, string>) {
    this.#acts = steps.map(({ act }) => act as PlanAct);
    this.#writings = this.#acts.filter((act): act is Writing => "data" in act);
    this.#rows = rows;
    this.#ids = ids;
  }

  /** Rows that fell to the end of a page stay there until its next read, and one of them or beside them hides one row. */
  mayEnd(list: Pick<PlanList, "slice" | "page"> & { sort: string }, tail: { id: string }[], lost: number) {
    const written = new Set(this.#writings.map(({ row }) => this.#ids.get(row)));
    const fallen = this.#fallen.map((row) => this.#ids.get(row));
    const beside = tail.filter(({ id }) => !fallen.includes(id)).length;
    const mayHide = fallen.length && fallen.length + beside;
    return PlanReads.keepsFallen(list) && lost <= mayHide && tail.every(({ id }) => written.has(id));
  }

  /** How many rows may have left a list, which leave its page as much shorter. */
  leaving({ slice }: Pick<PlanList, "slice">) {
    const removed = this.#acts.filter((act) => act.do === "remove").length;
    return removed + (slice === "inSpace" ? 0 : this.#writings.length);
  }

  //? Two people may write one row in either order, so each value below another it had counts.
  get #fallen() {
    const highest = new Map(Object.entries(this.#rows).map(([name, { score }]) => [name, score]));
    for (const { row, data } of this.#writings) highest.set(row, Math.max(highest.get(row) ?? data.score, data.score));
    return this.#writings.filter(({ row, data }) => data.score < (highest.get(row) ?? 0)).map(({ row }) => row);
  }
}
