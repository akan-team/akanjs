import { FIELD_META } from "akanjs/base";
import type { DynamicRecord } from "akanjs/common";
import type { LiveEventPayload } from "akanjs/signal";
import type { LiveSubscribePolicy } from "../fetch/client/liveReads";
import { showActionErrorMessage } from "./actionErrorMessage";
import { applyLiveActionOf, type LiveRereadSlot } from "./applyLiveAction";
import { filledPageOf } from "./filledPageOf";
import { LiveReread } from "./liveReread";
import { owedRead } from "./owedRead";
import type { ReadOrder } from "./ReadOrder";
import { rowsAlone, type SliceListContext } from "./sliceListActions";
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

const livePauseIdxsOf = ({ live, args }: SliceListContext["slice"]) =>
  (live?.pauseOn ?? []).map((name) => args.findIndex((arg) => arg.name === name)).filter((idx) => idx >= 0);

const readOwnFields = (list: SliceListContext, self: SetGet, again: LiveReread, event: LiveEventPayload) => {
  const { begun } = list.requests.rows;
  //? Loaded by the first such event, as most lists have no field of the reader's own.
  void import("./liveOwnReads").then(
    ({ LiveOwnReads }) => LiveOwnReads.of(again, { list, self }).ask(event, begun),
    () => again.ask(event),
  );
};

export const sliceLiveActionsOf = (list: SliceListContext) => {
  const { fetch, keys, slice, requests, room, told, roomArgsOf, signatureIn, shownIn, namesOfSlice } = list;
  const reread: LiveRereadSlot = { open: null, counters: null };
  const applyRow = applyLiveActionOf(list, reread)[namesOfSlice.applyLiveModel];
  const isCounting = hasLiveCounters(list);
  let liveWatchers = 0;
  let liveClosed: { signature: string; rows: unknown; begun: number } | null = null;
  let filling: ReturnType<typeof setTimeout> | undefined;
  const isEmptied = (self: SetGet) => !requests.isOpen && !!filledPageOf(self.get(), keys);
  const actionsOf = (self: SetGet) => self as unknown as DynamicRecord;
  const fill = (self: SetGet) => {
    const refresh = actionsOf(self)[namesOfSlice.refreshModel] as (form: object) => Promise<void>;
    const isOwed = () => isEmptied(self);
    if (isOwed()) void owedRead(namesOfSlice.modelList, () => refresh({ untilAnswered: true }), isOwed).run();
  };
  const rowsDrawnIn = (self: SetGet) => (self.get() as { [key: string]: unknown })[namesOfSlice.modelInitList];
  const closeLiveWatch = (self: SetGet) => {
    told.forget();
    reread.open?.stop();
    reread.counters?.stop();
    reread.open = null;
    reread.counters = null;
    if (!room.signature) return;
    liveClosed = { signature: room.signature, rows: rowsDrawnIn(self), begun: requests.rows.begun };
    room.close();
  };
  const livePauseIdxs = livePauseIdxsOf(slice);
  return {
    [namesOfSlice.applyLiveModel]: function (this: SetGet, event: LiveEventPayload, { isOwn = false } = {}) {
      //? A turn later, as the action that removed the row may read the list by itself.
      if (isOwn && event.op === "leave") {
        clearTimeout(filling);
        filling = setTimeout(() => fill(this));
      }
      if (!slice.live) return;
      if (requests.isOpen) requests.passed.set(event.id, event);
      const { begun } = requests.rows;
      told.follow(shownIn(this), begun, isOwn ? event.id : undefined);
      const isMove = event.op === "enter" || event.op === "leave";
      const isNews = !isMove || !reread.open || told.tell(event.id, event.op === "enter", { begun, isOwn });
      const showTold = () => {
        told.show(shownIn(this), event.id);
        if (requests.isOpen && !told.isSure(event.id)) requests.away.add(event.id);
      };
      // One's own removal has dropped the row by now, and only the event of it is still to come.
      if (isOwn && event.op === "leave") return showTold();
      const hadRows = shownIn(this).rows.length > 0;
      applyRow.call(this, event, { isOwn, isNews });
      showTold();
      if (event.own && reread.open) readOwnFields(list, this, reread.open, event);
      if (event.op === "leave" && hadRows && isEmptied(this)) reread.open?.ask({ viewers: event.viewers });
      // After the rows, whose own read may have begun by now and brings the counters too.
      if (isOwn || isNews || event.op !== "enter") reread.counters?.ask({ viewers: event.viewers, isOwn });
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
      told.follow(shownIn(this), requests.rows.begun);
      told.show(shownIn(this));
      if (room.signature) room.verify();
      if (!signature || room.signature) return;
      const self = actionsOf(this);
      const applyLive = self[namesOfSlice.applyLiveModel] as (event: unknown) => void;
      // Rows of another query are on screen before the page moves the room to it, and an event till then is not of them.
      const apply = (event: unknown) => {
        if (room.isOf(signatureIn(this))) applyLive(event);
      };
      const refresh = self[namesOfSlice.refreshModel] as (form: object) => Promise<void>;
      // The generated subscriber serializes room args as the list query does; a hand-built id would not.
      const subscribe = fetch[keys.endpoint.subscribeLive] as ((...args: unknown[]) => () => void) | undefined;
      if (!subscribe) return;
      const { reread: again, missed } = owedRereadOf({
        name: namesOfSlice.modelList,
        order: requests.rows,
        read: (signal) => {
          const isUncounted = !isCounting && !requests.isCountOwed;
          return refresh({ invalidate: true, untilAnswered: true, signal, [rowsAlone]: isUncounted });
        },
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
          told.forget();
          requests.oweCount();
          this.set({ [namesOfSlice.modelStaleAt]: new Date() });
          void missed.run();
        },
        //? Watched again only by the next watch, so a refused room costs one subscribe per mount, never a retry loop.
        onRefused: (error: unknown) => {
          if (room.signature === signature) room.drop();
          liveClosed = { signature, rows: rowsDrawnIn(this), begun: requests.rows.begun };
          this.set({ [namesOfSlice.modelStaleAt]: new Date() });
          const store = this as unknown as { showMessage?: (message: object) => void };
          const show = (content: string) =>
            store.showMessage?.({ type: "error", key: namesOfSlice.watchLiveModel, duration: 5, content });
          showActionErrorMessage(error, show, false);
        },
      };
      room.open(signature, (reads) => subscribe(...args, apply, { ...policy, reads }), signatureIn(this));
      // Rows that were there as the room was last closed missed the events sent meanwhile, as on a page shown again.
      if (
        liveClosed?.signature !== signature ||
        liveClosed.rows !== rows ||
        requests.rows.hasReadSince(liveClosed.begun)
      )
        return;
      requests.oweCount();
      this.set({ [namesOfSlice.modelStaleAt]: new Date() });
      const { begun } = requests.rows;
      //? After the page's other effects, one of which may read the list for arguments of its own.
      queueMicrotask(() => {
        if (requests.rows.begun === begun) again.ask({ isOwn: true });
      });
    },
  };
};
