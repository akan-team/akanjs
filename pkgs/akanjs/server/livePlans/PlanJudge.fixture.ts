import type { LivePlan } from "./livePlan.fixture";
import { type PlanPage, PlanReader, type ShownRow } from "./PlanPage.fixture";
import { PlanReads } from "./PlanReads.fixture";
import { PlanWrites } from "./PlanWrites.fixture";

export interface PlanFault {
  what: string;
  [said: string]: unknown;
}

type Shown = ReturnType<PlanPage["shown"]>[number];

/** Whether each list on screen is what a person who opens the same page now would read. */
export class PlanJudge {
  readonly #reader: PlanReader;
  readonly #origins: string[];
  readonly #plan: LivePlan;
  readonly #writes: PlanWrites;
  readonly #space: string;
  readonly #ids: Map<string, string>;

  constructor(plan: LivePlan, origins: string[], space: string, ids: Map<string, string>) {
    this.#reader = new PlanReader(plan.model, origins[0]);
    this.#origins = origins;
    this.#plan = plan;
    this.#writes = new PlanWrites(plan, ids);
    this.#space = space;
    this.#ids = ids;
  }

  /** `isFresh` once every list was read again: each holds the very rows of its page then. */
  async fault(pages: PlanPage[], { isFresh = false } = {}): Promise<PlanFault | null> {
    for (const [idx, page] of pages.entries()) {
      const opened = page.opened();
      if (!opened || page.failures.length || !this.#isOnlyWrittenBy(idx, opened.id)) continue;
      const stored = await this.#reader.one(opened.id);
      if (!Bun.deepEquals(opened, stored)) return { what: "the open document is old", tab: idx, opened, stored };
    }
    for (const [idx, page] of pages.entries())
      for (const shown of page.shown()) {
        if (shown.isPaused) continue;
        const fault = await this.#faultIn(shown, page.as, isFresh);
        if (fault) return { tab: idx, list: shown.slice, args: shown.args.slice(1), ...fault };
      }
    return await this.#roomFault(pages);
  }

  //? An open document is not live: it follows the page's own writes alone.
  #isOnlyWrittenBy(page: number, id: string) {
    const writes = ["create", "update", "merge", "ahead", "remove"];
    return this.#plan.steps.every(({ act, page: by }) => {
      const isOfIt = "row" in act && writes.includes(act.do) && this.#ids.get(act.row) === id;
      return !isOfIt || (by === page && act.do !== "remove");
    });
  }

  async #roomFault(pages: PlanPage[]): Promise<PlanFault | null> {
    const open = pages.flatMap((page) => page.shown().filter(({ isPaused }) => !isPaused));
    const rooms = (await Promise.all(this.#origins.map((origin) => PlanReader.rooms(origin, this.#space)))).flat();
    if (rooms.length === open.length) return null;
    const what = rooms.length > open.length ? "a room is left behind" : "a list has no room";
    return { what, rooms, open: open.map(({ slice, args }) => [slice, ...args]) };
  }

  async #faultIn(shown: Shown, as: string | null, isFresh: boolean): Promise<PlanFault | null> {
    const { slice, args, sort, limit, page, isCumulative, rows, insight, hasMore, lastPage, isLoading } = shown;
    const fresh = await this.#reader.read(slice, args, sort, as);
    const said = {
      sort,
      limit,
      page,
      ...(isCumulative ? { isCumulative } : {}),
      shown: rows.map(told),
      fresh: fresh.rows.map(told),
      insight,
      freshInsight: fresh.insight,
      hasMore,
      lastPage,
    };
    const ofId = new Map(fresh.rows.map((row) => [row.id, row]));
    const total = fresh.rows.length;
    if (isLoading) return { what: "a list goes on loading", ...said };
    if (new Set(rows.map(({ id }) => id)).size < rows.length) return { what: "a row is shown twice", ...said };
    if (rows.some(({ id }) => !ofId.has(id))) return { what: "a row that left is shown", ...said };
    if (rows.some((row) => !Bun.deepEquals(row, ofId.get(row.id)))) return { what: "an old value is shown", ...said };
    const places = rows.map(({ id }) => fresh.rows.findIndex((row) => row.id === id));
    const first = (page - 1) * limit;
    if (isFresh && !isCumulative) {
      const all = fresh.rows.slice(first, limit ? first + limit : undefined);
      if (!Bun.deepEquals(rows, all)) return { what: "a list just read holds other rows", ...said };
    }
    const isOutOfOrder = places.some((place, idx) => idx > 0 && place < places[idx - 1]);
    if (isOutOfOrder && !PlanReads.keepsMoved(shown)) return { what: "a row in the wrong place", ...said };
    if (page === 1) {
      const what = `a row is missing between two${isCumulative ? " of a list loaded further" : ""}`;
      const gap = places.findIndex((place, idx) => place !== idx);
      const lost = fresh.rows.slice(0, rows.length).filter(({ id }) => !rows.some((row) => row.id === id)).length;
      const isKnownGap = PlanReads.missesRisen(shown) || this.#writes.mayEnd(shown, rows.slice(gap), lost);
      if (gap >= 0 && !isKnownGap) return { what, ...said };
      if (!rows.length && total) return { what: "an emptied page is left empty", ...said };
      if (rows.length < total && !hasMore) return { what: "rows are missing and cannot be loaded", ...said };
      if (!isCumulative && limit && rows.length > limit) return { what: "a page is longer than its limit", ...said };
      const short = isCumulative || !limit ? 0 : Math.min(limit, total) - rows.length;
      if (short > this.#writes.leaving(shown)) return { what: "a page is shorter than by the rows that left", ...said };
    }
    if (insight.doneCount !== fresh.insight.doneCount) return { what: "a counter is off", ...said };
    //? A list read on one server may hold a write whose event is still on its way from the other, and count it twice.
    if (this.#origins.length > 1 && rows.length < total) return null;
    if (insight.count !== fresh.insight.count) return { what: "the count is off", ...said };
    if (limit && lastPage !== Math.max(Math.ceil(total / limit), 1)) return { what: "the last page is off", ...said };
    return null;
  }
}

const told = ({ id, shelf, title, score, owner }: ShownRow) => `${id.slice(-4)} ${shelf} ${title} ${score} ${owner}`;
