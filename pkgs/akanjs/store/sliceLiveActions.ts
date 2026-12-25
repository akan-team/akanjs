import { DataList } from "akanjs/base";
import type { DynamicRecord } from "akanjs/common";
import type { BaseInsight, BaseObject } from "akanjs/constant";
import type { LiveEventPayload } from "akanjs/signal";
import type { LiveSubscribePolicy } from "../fetch/client/liveReads";
import { showActionErrorMessage } from "./actionErrorMessage";
import { liveCatchUp } from "./liveCatchUp";
import {
  isLiveOrderKnown,
  liveLiftIndex,
  liveMoveOf,
  livePlacementIndex,
  type LivePlacementProps,
  type LiveSortableRow,
  mayLiveRowMove,
} from "./liveInsert";
import { LiveReread } from "./liveReread";
import type { SliceListContext } from "./sliceListActions";
import type { SetGet } from "./types";

type Light = BaseObject;
interface Insight {
  count: number;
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

export const sliceLiveActionsOf = (list: SliceListContext) => {
  const { fetch, cnst, keys, slice, requests, room, roomArgsOf, namesOfSlice, lastPageFrom } = list;
  let reread: LiveReread | null = null;
  let liveWatchers = 0;
  let liveClosed: { signature: string; at: Date } | null = null;
  let catchUp: ReturnType<typeof liveCatchUp> | null = null;
  const closeLiveWatch = () => {
    catchUp?.stop();
    reread?.stop();
    reread = null;
    if (!room.signature) return;
    liveClosed = { signature: room.signature, at: new Date() };
    room.close();
  };
  const livePauseIdxs = (slice.live?.pauseOn ?? [])
    .map((name) => slice.args.findIndex((arg) => arg.name === name))
    .filter((idx) => idx >= 0);
  return {
    // Membership was decided server-side; a row is placed only where its position is knowable, else the list is read again.
    [namesOfSlice.applyLiveModel]: function (this: SetGet, event: LiveEventPayload, { isOwn = false } = {}) {
      const currentState = this.get() as { [key: string]: any };
      const modelList = currentState[namesOfSlice.modelList] as DataList<Light>;
      const staleAt = { [namesOfSlice.modelStaleAt]: new Date() };
      const readAgain = () => {
        this.set(staleAt);
        reread?.ask({ viewers: event.viewers, isOwn });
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
      if (reread && isNew && !(light && isLiveOrderKnown(windowFor(light)))) {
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
    // Points this slice's live room at `queryArgs` for one more watcher, or lets one go on null; the last one closes it.
    [namesOfSlice.watchLiveModel]: function (this: SetGet, queryArgs: unknown[] | null) {
      if (!slice.live) return;
      if (!queryArgs) {
        liveWatchers = Math.max(liveWatchers - 1, 0);
        //? A tick later, as StrictMode or a remount lets go and watches again within one commit.
        if (!liveWatchers)
          queueMicrotask(() => {
            if (!liveWatchers) closeLiveWatch();
          });
        return;
      }
      liveWatchers += 1;
      const args = roomArgsOf(queryArgs);
      // A filled `pauseOn` argument closes the room as null does, until it is cleared.
      const paused = livePauseIdxs.some((idx) => args[idx] != null);
      const signature = paused ? null : JSON.stringify(args);
      if (signature !== room.signature) closeLiveWatch();
      const state = this.get() as { [key: string]: any };
      room.seeded(state[namesOfSlice.modelInitList] as object);
      if (room.signature) room.verify();
      if (!signature || room.signature) return;
      const self = this as unknown as DynamicRecord;
      const apply = self[namesOfSlice.applyLiveModel] as (event: unknown) => void;
      const refresh = self[namesOfSlice.refreshModel] as (form: object) => Promise<void>;
      // The generated subscriber serializes room args as the list query does; a hand-built id would not.
      const subscribe = fetch[keys.endpoint.subscribeLive] as ((...args: unknown[]) => () => void) | undefined;
      if (!subscribe) return;
      const again = new LiveReread({
        read: () => missed.run(),
        readAt: () =>
          Math.max(requests.readAt, (this.get() as { [key: string]: Date })[namesOfSlice.modelInitAt].getTime()),
        isLoading: () => requests.isOpen,
      });
      const missed = liveCatchUp(
        namesOfSlice.modelList,
        () => refresh({ invalidate: true, untilAnswered: true, signal: again.signal }),
        () => {
          const now = this.get() as { [key: string]: Date };
          return now[namesOfSlice.modelInitAt] < now[namesOfSlice.modelStaleAt];
        },
      );
      catchUp = missed;
      reread = again;
      const policy: LiveSubscribePolicy = {
        crystalize: false,
        // The events missed while the socket was down are gone, so the list is refetched rather than patched. A server
        // that just came back is asked by every client at once, so a read it cannot answer yet is sent again.
        onResync: () => {
          this.set({ [namesOfSlice.modelStaleAt]: new Date() });
          void missed.run();
        },
        //? Watched again only by the next watch, so a refused room costs one subscribe per mount, never a retry loop.
        onRefused: (error: unknown) => {
          if (room.signature === signature) room.drop();
          liveClosed = { signature, at: new Date() };
          this.set({ [namesOfSlice.modelStaleAt]: new Date() });
          const store = this as unknown as { showMessage?: (message: object) => void };
          showActionErrorMessage(error, (content) =>
            store.showMessage?.({ type: "error", key: namesOfSlice.watchLiveModel, duration: 5, content }),
          );
        },
      };
      room.open(signature, (reads) => subscribe(...args, (event: unknown) => apply(event), { ...policy, reads }));
      // Rows older than the room's last close missed the events sent while it was closed, as on a page shown again.
      const modelInitAt = state[namesOfSlice.modelInitAt] as Date;
      if (liveClosed?.signature === signature && modelInitAt < liveClosed.at)
        this.set({ [namesOfSlice.modelStaleAt]: new Date() });
    },
  };
};
