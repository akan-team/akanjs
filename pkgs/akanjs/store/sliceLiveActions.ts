import { type DataList, FIELD_META } from "akanjs/base";
import type { DynamicRecord } from "akanjs/common";
import type { BaseObject } from "akanjs/constant";
import type { LiveEventPayload } from "akanjs/signal";
import type { LiveSubscribePolicy } from "../fetch/client/liveReads";
import { showActionErrorMessage } from "./actionErrorMessage";
import { applyLiveActionOf, type LiveRereadSlot } from "./applyLiveAction";
import { LiveReread } from "./liveReread";
import { owedRead } from "./owedRead";
import type { ReadOrder } from "./ReadOrder";
import type { SliceListContext } from "./sliceListActions";
import type { SetGet } from "./types";

interface OwedReread {
  name: string;
  order: ReadOrder;
  read: (signal: AbortSignal) => Promise<void>;
  isLoading: () => boolean;
}

const owedRereadOf = ({ name, order, read, isLoading }: OwedReread) => {
  let begun = 0;
  const reread = new LiveReread({ read: () => missed.run(), order, isLoading });
  const missed = owedRead(
    name,
    () => {
      begun = order.begun;
      return read(reread.signal);
    },
    () => !order.hasReadSince(begun),
    () => reread.ask({ isOwn: true }),
  );
  reread.signal.addEventListener("abort", missed.stop, { once: true });
  return { reread, missed };
};

/** Whether a live list has a counter besides `count`, the only one its events move by themselves. */
const hasLiveCounters = ({ cnst, slice }: SliceListContext) =>
  !!slice.live &&
  Object.entries(cnst.insight[FIELD_META]).some(([key, field]) => key !== "count" && field.getProps().accumulate);

export const sliceLiveActionsOf = (list: SliceListContext) => {
  const { fetch, keys, slice, requests, room, roomArgsOf, namesOfSlice } = list;
  const reread: LiveRereadSlot = { open: null, counters: null };
  const applyRow = applyLiveActionOf(list, reread)[namesOfSlice.applyLiveModel];
  const isCounting = hasLiveCounters(list);
  let liveWatchers = 0;
  let liveClosed: { signature: string; rows: unknown; begun: number } | null = null;
  const rowsDrawnIn = (self: SetGet) => (self.get() as { [key: string]: unknown })[namesOfSlice.modelInitList];
  /** One's own new rows whose event is still to come. Somebody else's, here before its event, may not be counted. */
  const ownRows = new Set<string>();
  const closeLiveWatch = (self: SetGet) => {
    ownRows.clear();
    reread.open?.stop();
    reread.counters?.stop();
    reread.open = null;
    reread.counters = null;
    if (!room.signature) return;
    liveClosed = { signature: room.signature, rows: rowsDrawnIn(self), begun: requests.rows.begun };
    room.close();
  };
  const livePauseIdxs = (slice.live?.pauseOn ?? [])
    .map((name) => slice.args.findIndex((arg) => arg.name === name))
    .filter((idx) => idx >= 0);
  return {
    [namesOfSlice.applyLiveModel]: function (this: SetGet, event: LiveEventPayload, { isOwn = false } = {}) {
      const modelList = (this.get() as { [key: string]: unknown })[namesOfSlice.modelList] as DataList<BaseObject>;
      const isHere = modelList.has(event.id);
      const isEcho = !isOwn && ownRows.delete(event.id) && event.op === "enter" && isHere;
      if (isOwn && !isHere && reread.counters) ownRows.add(event.id);
      applyRow.call(this, event, { isOwn });
      // After the rows, whose own read may have begun by now and brings the counters too.
      if (!isEcho) reread.counters?.ask({ viewers: event.viewers, isOwn });
    },
    // Points this slice's live room at `queryArgs` for one more watcher, or lets one go on null; the last one closes it.
    [namesOfSlice.watchLiveModel]: function (this: SetGet, queryArgs: unknown[] | null) {
      if (!slice.live) return;
      if (!queryArgs) {
        liveWatchers = Math.max(liveWatchers - 1, 0);
        //? A tick later, as StrictMode or a remount lets go and watches again within one commit.
        if (!liveWatchers)
          queueMicrotask(() => {
            if (!liveWatchers) closeLiveWatch(this);
          });
        return;
      }
      liveWatchers += 1;
      const args = roomArgsOf(queryArgs);
      // A filled `pauseOn` argument closes the room as null does, until it is cleared.
      const paused = livePauseIdxs.some((idx) => args[idx] != null);
      const signature = paused ? null : JSON.stringify(args);
      if (signature !== room.signature) closeLiveWatch(this);
      const rows = rowsDrawnIn(this);
      room.seeded(rows as object);
      if (room.signature) room.verify();
      if (!signature || room.signature) return;
      const self = this as unknown as DynamicRecord;
      const apply = self[namesOfSlice.applyLiveModel] as (event: unknown) => void;
      const refresh = self[namesOfSlice.refreshModel] as (form: object) => Promise<void>;
      // The generated subscriber serializes room args as the list query does; a hand-built id would not.
      const subscribe = fetch[keys.endpoint.subscribeLive] as ((...args: unknown[]) => () => void) | undefined;
      if (!subscribe) return;
      const { reread: again, missed } = owedRereadOf({
        name: namesOfSlice.modelList,
        order: requests.rows,
        read: (signal) => refresh({ invalidate: true, untilAnswered: true, signal }),
        isLoading: () => requests.isOpen,
      });
      reread.open = again;
      if (isCounting)
        reread.counters = owedRereadOf({
          name: namesOfSlice.modelInsight,
          order: requests.counters,
          read: async (signal) => {
            //? Begun before its code is there: an event that comes meanwhile is read for again, as in any slow read.
            const read = requests.counters.begin();
            const { readLiveCounters } = await import("./liveCounters");
            await readLiveCounters(list, this, read, signal);
          },
          isLoading: () => requests.isOpen || again.isPlanned,
        }).reread;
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
          liveClosed = { signature, rows: rowsDrawnIn(this), begun: requests.rows.begun };
          this.set({ [namesOfSlice.modelStaleAt]: new Date() });
          const store = this as unknown as { showMessage?: (message: object) => void };
          showActionErrorMessage(error, (content) =>
            store.showMessage?.({ type: "error", key: namesOfSlice.watchLiveModel, duration: 5, content }),
          );
        },
      };
      room.open(signature, (reads) => subscribe(...args, (event: unknown) => apply(event), { ...policy, reads }));
      // Rows that were there as the room was last closed missed the events sent meanwhile, as on a page shown again.
      if (
        liveClosed?.signature !== signature ||
        liveClosed.rows !== rows ||
        requests.rows.hasReadSince(liveClosed.begun)
      )
        return;
      this.set({ [namesOfSlice.modelStaleAt]: new Date() });
      const { begun } = requests.rows;
      //? After the page's other effects, one of which may read the list for arguments of its own.
      queueMicrotask(() => {
        if (requests.rows.begun === begun) again.ask({ isOwn: true });
      });
    },
  };
};
