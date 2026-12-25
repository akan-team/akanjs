import type { DynamicRecord } from "akanjs/common";
import type { LiveSubscribePolicy } from "../fetch/client/liveReads";
import { showActionErrorMessage } from "./actionErrorMessage";
import { applyLiveActionOf, type LiveRereadSlot } from "./applyLiveAction";
import { liveCatchUp } from "./liveCatchUp";
import { LiveReread } from "./liveReread";
import type { SliceListContext } from "./sliceListActions";
import type { SetGet } from "./types";

export const sliceLiveActionsOf = (list: SliceListContext) => {
  const { fetch, keys, slice, requests, room, roomArgsOf, namesOfSlice } = list;
  const reread: LiveRereadSlot = { open: null };
  let liveWatchers = 0;
  let liveClosed: { signature: string; rows: unknown; begun: number } | null = null;
  let catchUp: ReturnType<typeof liveCatchUp> | null = null;
  const rowsDrawnIn = (self: SetGet) => (self.get() as { [key: string]: unknown })[namesOfSlice.modelInitList];
  const closeLiveWatch = (self: SetGet) => {
    catchUp?.stop();
    reread.open?.stop();
    reread.open = null;
    if (!room.signature) return;
    liveClosed = { signature: room.signature, rows: rowsDrawnIn(self), begun: requests.begun };
    room.close();
  };
  const livePauseIdxs = (slice.live?.pauseOn ?? [])
    .map((name) => slice.args.findIndex((arg) => arg.name === name))
    .filter((idx) => idx >= 0);
  return {
    ...applyLiveActionOf(list, reread),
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
      const again = new LiveReread({
        read: () => missed.run(),
        begun: () => requests.begun,
        hasReadSince: (begun) => requests.hasReadSince(begun),
        isLoading: () => requests.isOpen,
      });
      let begunBeforeMissed = 0;
      const missed = liveCatchUp(
        namesOfSlice.modelList,
        () => {
          begunBeforeMissed = requests.begun;
          return refresh({ invalidate: true, untilAnswered: true, signal: again.signal });
        },
        () => !requests.hasReadSince(begunBeforeMissed),
      );
      catchUp = missed;
      reread.open = again;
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
          liveClosed = { signature, rows: rowsDrawnIn(this), begun: requests.begun };
          this.set({ [namesOfSlice.modelStaleAt]: new Date() });
          const store = this as unknown as { showMessage?: (message: object) => void };
          showActionErrorMessage(error, (content) =>
            store.showMessage?.({ type: "error", key: namesOfSlice.watchLiveModel, duration: 5, content }),
          );
        },
      };
      room.open(signature, (reads) => subscribe(...args, (event: unknown) => apply(event), { ...policy, reads }));
      // Rows that were there as the room was last closed missed the events sent meanwhile, as on a page shown again.
      if (liveClosed?.signature !== signature || liveClosed.rows !== rows || requests.hasReadSince(liveClosed.begun))
        return;
      this.set({ [namesOfSlice.modelStaleAt]: new Date() });
      const { begun } = requests;
      //? After the page's other effects, one of which may read the list for arguments of its own.
      queueMicrotask(() => {
        if (requests.begun === begun) again.ask({ isOwn: true });
      });
    },
  };
};
