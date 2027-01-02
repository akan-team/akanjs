import { DataList } from "akanjs/base";
import type { BaseInsight, BaseObject } from "akanjs/constant";
import type { LiveEventPayload } from "akanjs/signal";
import {
  isLiveOrderKnown,
  isLivePlaceSure,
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

//? A list loaded without its insight has the rows in hand for a count, whatever else the query matches.
const countOf = (state: { [key: string]: any }, names: SliceListContext["namesOfSlice"]) =>
  !state[names.hasInsightOfModel] && state[names.hasMoreOfModel]
    ? Number.POSITIVE_INFINITY
    : (state[names.modelInsight] as Insight).count;

/** What decides where a row stands in the list on screen. */
export const windowIn = (
  state: { [key: string]: any },
  { namesOfSlice, slice, fetch, refName }: SliceListContext,
): Omit<LivePlacementProps, "row"> => ({
  list: (state[namesOfSlice.modelList] as DataList<Light>).values as unknown as LiveSortableRow[],
  page: state[namesOfSlice.pageOfModel] as number,
  limit: state[namesOfSlice.limitOfModel] as number,
  count: countOf(state, namesOfSlice),
  cumulative: state[namesOfSlice.isCumulativeOfModel] as boolean,
  hasMore: state[namesOfSlice.hasMoreOfModel] as boolean,
  sortKey: String(state[namesOfSlice.sortOfModel]),
  allowedSorts: slice.live?.sort ?? [],
  sorts: fetch.sortValueMap?.get(refName),
});

const isWholeList = ({ list, page, limit, cumulative, hasMore }: Omit<LivePlacementProps, "row">) =>
  page === 1 && !hasMore && (!limit || cumulative || list.length < limit);

/** The row as told, but for the viewer's own fields: of those the event has what a stranger reads. */
export const rowToldBy = ({ light, own }: LiveEventPayload, { cnst }: SliceListContext, held: Light | undefined) => {
  if (!light) return null;
  const row = new cnst.light().set(light) as unknown as Light;
  if (own && held) Object.assign(row, Object.fromEntries(own.map((key) => [key, held[key as keyof Light]])));
  return row;
};

/** What decides where this row stands in the list on screen. */
export const windowFor = (row: Light, state: { [key: string]: any }, list: SliceListContext): LivePlacementProps => ({
  ...windowIn(state, list),
  row: row as unknown as LiveSortableRow,
});

export const applyLiveActionOf = (list: SliceListContext, reread: LiveRereadSlot) => {
  const { cnst, requests, told, namesOfSlice, lastPageFrom } = list;
  return {
    // Membership was decided server-side; a row is placed only where its position is knowable, else the list is read again.
    [namesOfSlice.applyLiveModel]: function (
      this: SetGet,
      event: LiveEventPayload,
      { isOwn = false, isNews = true } = {},
    ) {
      const currentState = this.get() as { [key: string]: any };
      const modelList = currentState[namesOfSlice.modelList] as DataList<Light>;
      const modelSelection = currentState[namesOfSlice.modelSelection] as DataList<Light>;
      if (event.op === "leave" && modelSelection.has(event.id))
        this.set({ [namesOfSlice.modelSelection]: new DataList(modelSelection).delete(event.id) });
      const staleAt = { [namesOfSlice.modelStaleAt]: new Date() };
      const readAgain = () => {
        this.set(staleAt);
        if (event.op !== "update" && !reread.counters) requests.oweCount();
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
        const isHeld = modelList.has(event.id);
        if (!isHeld && !isNews) return;
        const left = isHeld ? new DataList(modelList).delete(event.id).save() : modelList;
        this.set({
          [namesOfSlice.modelList]: left,
          ...countedTo(Math.max(modelInsight.count - 1, left.length)),
          ...staleAt,
        });
        return;
      }
      const held = modelList.get(event.id);
      const light = rowToldBy(event, list, held);
      if (event.own && (held || event.op === "enter")) readAgain();
      const moreIf = (isLeftOut: boolean) => (isLeftOut ? { [namesOfSlice.hasMoreOfModel]: true } : {});
      // A paged window pushes its last row to the next page; a cumulative or `limit: 0` list keeps every row, as does one
      // that is about to be cumulative: the next rows were asked for from behind its last one.
      const listWith = (row: Light, index: number, rows: DataList<Light> = modelList) => {
        const inserted = [...rows.slice(0, index), row, ...rows.slice(index)];
        const isLong = !isCumulative && !!limit && inserted.length > limit;
        const kept = isLong && !requests.isLoadingMore ? inserted.slice(0, limit) : inserted;
        requests.isOverfull = isLong && requests.isLoadingMore;
        return { [namesOfSlice.modelList]: new DataList(kept as Light[]), ...moreIf(kept.length < inserted.length) };
      };
      // What the app set ahead of the server is on screen in the old place, so a place is found among the rows as placed.
      const placed = modelList.values.map((row) => told.placed(row.id) ?? row) as unknown[] as LiveSortableRow[];
      const placesFor = (row: Light) => ({ ...windowFor(row, currentState, list), list: placed });
      const sure = told.sureOf(modelList.values).length;
      const cameTo = (index: number) => told.stands(event.id, index < sure || sure === modelList.length);
      if (event.op === "update") {
        if (!light) {
          if (held) readAgain();
          return;
        }
        if (!held) {
          const lifted = liveLiftIndex(placesFor(light));
          // Not in this window: another page reads the new value when it is fetched.
          if (lifted === null) {
            if (mayLiveRowMove(windowFor(light, currentState, list))) readAgain();
            return;
          }
          this.set({ ...listWith(light, lifted), ...staleAt });
          cameTo(lifted);
          if (event.own) readAgain();
          return;
        }
        const [places, at] = [placesFor(light), modelList.indexOf(event.id)];
        const move = liveMoveOf(places, placed[at]);
        told.stands(event.id, isLivePlaceSure(places, placed[at], move?.index ?? at, sure));
        if (!move) {
          this.set({ [namesOfSlice.modelList]: new DataList(modelList).set(light).save() });
          if (mayLiveRowMove(places, placed[at])) readAgain();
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
      if (reread.open && isNew && !(light && isLiveOrderKnown(windowFor(light, currentState, list)))) {
        if (isNews) told.uncounted(event.id);
        readAgain();
        return;
      }
      if (isNew && !isNews) return;
      // A write between the read of the rows and that of the count is in one of them alone, so a whole list counts itself.
      const isWhole = isWholeList(windowIn(currentState, list));
      if (!isNew && isNews && (isWhole ? modelInsight.count !== modelList.length : requests.isCountBehind)) {
        this.set({ ...countedTo(isWhole ? modelList.length : modelInsight.count + 1), ...staleAt });
        return;
      }
      const placement = light && isNew ? livePlacementIndex(placesFor(light)) : null;
      if (!light || placement === null) {
        this.set({
          ...(isNew ? countedTo(modelInsight.count + 1) : {}),
          ...moreIf(isNew && !!limit && modelList.length >= limit),
          ...staleAt,
        });
        return;
      }
      const count = (isWhole ? modelList.length : modelInsight.count) + 1;
      this.set({ ...listWith(light, placement), ...countedTo(count), ...staleAt });
      cameTo(placement);
    },
  };
};
