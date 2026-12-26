import { DataList } from "akanjs/base";
import type { BaseInsight, BaseObject } from "akanjs/constant";
import type { LiveEventPayload } from "akanjs/signal";
import {
  isLiveOrderKnown,
  liveLiftIndex,
  liveMoveOf,
  livePlacementIndex,
  type LivePlacementProps,
  type LiveSortableRow,
  mayLiveRowMove,
} from "./liveInsert";
import type { LiveReread } from "./liveReread";
import type { SliceListContext } from "./sliceListActions";
import type { SetGet } from "./types";

type Light = BaseObject;
interface Insight {
  count: number;
}

/** Holds the delayed reads of the list and of its counters while its room is open. */
export interface LiveRereadSlot {
  open: LiveReread | null;
  /** `null` too for an insight whose events tell every number. */
  counters: LiveReread | null;
}

const liveWindowsOf =
  (state: { [key: string]: any }, { namesOfSlice, slice, fetch, refName }: SliceListContext) =>
  (row: Light): LivePlacementProps => ({
    list: (state[namesOfSlice.modelList] as DataList<Light>).values as unknown as LiveSortableRow[],
    row: row as unknown as LiveSortableRow,
    page: state[namesOfSlice.pageOfModel] as number,
    limit: state[namesOfSlice.limitOfModel] as number,
    count: (state[namesOfSlice.modelInsight] as Insight).count,
    cumulative: state[namesOfSlice.isCumulativeOfModel] as boolean,
    hasMore: state[namesOfSlice.hasMoreOfModel] as boolean,
    sortKey: String(state[namesOfSlice.sortOfModel]),
    allowedSorts: slice.live?.sort ?? [],
    sorts: fetch.sortValueMap?.get(refName),
  });

export const applyLiveActionOf = (list: SliceListContext, reread: LiveRereadSlot) => {
  const { cnst, namesOfSlice, lastPageFrom } = list;
  return {
    // Membership was decided server-side; a row is placed only where its position is knowable, else the list is read again.
    [namesOfSlice.applyLiveModel]: function (this: SetGet, event: LiveEventPayload, { isOwn = false } = {}) {
      const currentState = this.get() as { [key: string]: any };
      const modelList = currentState[namesOfSlice.modelList] as DataList<Light>;
      const staleAt = { [namesOfSlice.modelStaleAt]: new Date() };
      const readAgain = () => {
        this.set(staleAt);
        reread.open?.ask({ viewers: event.viewers, isOwn });
      };
      // The refetch in flight may have read before this event, so it cannot be patched in, only remembered.
      if (event.op === "invalidate" || (currentState[namesOfSlice.modelListLoading] as boolean)) {
        readAgain();
        return;
      }
      const modelInsight = currentState[namesOfSlice.modelInsight] as Insight & BaseInsight;
      const limit = currentState[namesOfSlice.limitOfModel] as number;
      const isCumulative = currentState[namesOfSlice.isCumulativeOfModel] as boolean;
      const countedTo = (count: number) => ({
        [namesOfSlice.modelInsight]: new cnst.insight().set({ ...modelInsight, count }),
        ...lastPageFrom(count, limit),
      });
      if (event.op === "leave") {
        if (!modelList.has(event.id)) return;
        this.set({
          [namesOfSlice.modelList]: new DataList(modelList).delete(event.id).save(),
          ...countedTo(Math.max(modelInsight.count - 1, 0)),
          ...staleAt,
        });
        return;
      }
      const light = event.light ? (new cnst.light().set(event.light) as unknown as Light) : null;
      const moreIf = (isLeftOut: boolean) => (isLeftOut ? { [namesOfSlice.hasMoreOfModel]: true } : {});
      // A paged window pushes its last row to the next page; a cumulative or `limit: 0` list keeps every row.
      const listWith = (row: Light, index: number, rows: DataList<Light> = modelList) => {
        const inserted = [...rows.slice(0, index), row, ...rows.slice(index)];
        const kept = isCumulative || !limit ? inserted : inserted.slice(0, limit);
        return { [namesOfSlice.modelList]: new DataList(kept as Light[]), ...moreIf(kept.length < inserted.length) };
      };
      const windowFor = liveWindowsOf(currentState, list);
      if (event.op === "update") {
        const held = modelList.get(event.id);
        if (!light) {
          if (held) readAgain();
          return;
        }
        if (!held) {
          const lifted = liveLiftIndex(windowFor(light));
          // Not in this window: another page reads the new value when it is fetched.
          if (lifted === null) {
            if (mayLiveRowMove(windowFor(light))) readAgain();
            return;
          }
          this.set({ ...listWith(light, lifted), ...staleAt });
          return;
        }
        const move = liveMoveOf(windowFor(light), held as unknown as LiveSortableRow);
        if (!move) {
          this.set({ [namesOfSlice.modelList]: new DataList(modelList).set(light).save() });
          if (mayLiveRowMove(windowFor(light), held as unknown as LiveSortableRow)) readAgain();
          return;
        }
        this.set({
          ...listWith(light, move.index, new DataList(modelList).delete(event.id)),
          ...(move.isPastTail ? staleAt : {}),
        });
        return;
      }
      // A row already in the window is an echo of an applied insert, so the count must not rise twice.
      const isNew = !modelList.has(event.id);
      if (reread.open && isNew && !(light && isLiveOrderKnown(windowFor(light)))) {
        readAgain();
        return;
      }
      const placement = light && isNew ? livePlacementIndex(windowFor(light)) : null;
      if (!light || placement === null) {
        this.set({
          ...(isNew ? countedTo(modelInsight.count + 1) : {}),
          ...moreIf(isNew && !!limit && modelList.length >= limit),
          ...staleAt,
        });
        return;
      }
      this.set({ ...listWith(light, placement), ...countedTo(modelInsight.count + 1), ...staleAt });
    },
  };
};
