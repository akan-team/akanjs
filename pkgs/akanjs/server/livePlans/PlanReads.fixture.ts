import type { LivePlan, PlanList, PlanSlice } from "./livePlan.fixture";
import type { PlanFault } from "./PlanJudge.fixture";
import type { PlanPage } from "./PlanPage.fixture";

type Listed = Pick<PlanList, "slice"> & { sort: string; page?: number };

/** The sorts each slice names in `.live()`, where its events carry the row. */
const placed: Partial<Record<PlanSlice, string[]>> = {
  inSpace: ["latest", "byScore"],
  onShelf: ["latest", "byScore"],
  ofMine: ["latest"],
};
const isPlaced = ({ slice, sort }: Listed) => !!placed[slice]?.includes(sort);
const isMoving = ({ sort }: Listed) => sort === "byScore" || sort === "byTitle";

/** Which reads a page may send of its own accord, and what a list goes without until its next read. */
export class PlanReads {
  static readonly #writes = ["create", "update", "merge", "ahead", "remove"];
  /** The shortest pause before a list reads itself again is ten milliseconds of a plan. */
  static readonly #pauseMs = 8;

  /** A row of a later page whose sorted value changed stays where it is, under a sort the page could place it by. */
  static keepsMoved(list: Listed) {
    return (list.page ?? 1) > 1 && isMoving(list) && isPlaced(list);
  }

  /** A row whose value sent it past the last one shown stays on the first page as the last one. */
  static keepsFallen(list: Listed) {
    return (list.page ?? 1) === 1 && isMoving(list) && isPlaced(list);
  }

  /** An event that tells a row's id alone does not tell that it rose from below the page. */
  static missesRisen(list: Listed) {
    return list.slice === "scoring" && isMoving(list);
  }

  static fault(plan: LivePlan, pages: PlanPage[]): PlanFault | null {
    if (!plan.isSettled) return null;
    for (const [tab, { line, emptied }] of pages.entries()) {
      //? A page that lost its socket for want of time has missed events, and reads for them.
      if (line.sockets) continue;
      const lists = line.reads.filter(({ isCount }) => !isCount).map(({ path, at }) => ({ path, at: Math.round(at) }));
      //? No event brings the rows behind a page that lost its last one.
      const isNeedless = ({ path }: { path: string }) => !path.split("/").some((part) => emptied.has(part));
      const counts = line.reads.filter((read) => read.isCount && isNeedless(read));
      const needless = lists.filter(isNeedless);
      if (PlanReads.#tellsAll(plan) && needless.length)
        return { what: "a list was read for events that told all", tab, lists: needless };
      if (PlanReads.#tellsAll(plan) && plan.model === "planNote" && counts.length)
        return { what: "a list was counted for events that told all", tab, counts };
      const isWatching = plan.steps.every(({ page }) => page !== undefined && page !== tab);
      const isHasty = (path: string) => {
        const at = line.reads.filter((read) => read.path === path).map((read) => read.at);
        return at.some((begun, idx) => idx > 1 && begun - at[idx - 2] < PlanReads.#pauseMs);
      };
      if (isWatching && lists.some(({ path }) => isHasty(path)))
        return { what: "a list was read again without a pause", tab, lists };
    }
    return null;
  }

  /** Whether people do nothing but write, to lists that find the place of each row by themselves. */
  static #tellsAll({ pages, steps }: LivePlan) {
    const acts = steps.map(({ act }) => act.do as string);
    return (
      acts.every((act) => PlanReads.#writes.includes(act)) &&
      //? A change shown ahead that is refused is taken back by a read.
      !(acts.includes("ahead") && acts.includes("remove")) &&
      pages.every(({ lists }) => lists.every(isPlaced))
    );
  }
}
