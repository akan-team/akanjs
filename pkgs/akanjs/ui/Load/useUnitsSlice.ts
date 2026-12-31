"use client";
import { DataList } from "akanjs/base";
import { isRscNavigationFromCache, usePathCtx } from "akanjs/client";
import { type DynamicRecord, lowerlize } from "akanjs/common";
import type { ServerInit } from "akanjs/fetch";
import { st } from "akanjs/store";
import { usePageActivity } from "akanjs/webkit";
import { useContext, useEffect, useMemo, useReducer, useState } from "react";
import { LiveReads } from "../../fetch/client/liveReads";
import { owedRead } from "../../store/owedRead";
import { pageLeavingContext } from "../pageLeavingContext";
import { sliceNamesOf } from "../sliceNamesOf";
import { putBackOf, SliceClaim } from "./sliceClaim";
import { drawnOf, isOfAnother, isUnread, storePatchOf, windowOfInit } from "./sliceWindow";
import { useGrowingWindow } from "./useGrowingWindow";
import { pagingOf, useSlicePaging } from "./useSlicePaging";
import { type Reader, useTurn } from "./useTurn";

export const useUnitsSlice = <RefName extends string, Light extends { id: string }>(
  init: ServerInit<RefName, Light>,
  { asker, people }: Reader,
  staleTime?: number,
) => {
  const storeUse = st.use as { [key: string]: (option?: { agent?: boolean }) => unknown };
  const storeDo = st.do as unknown as { [key: string]: (...args: any[]) => Promise<void> };
  const storeGet = st.get as unknown as <T>() => { [key: string]: T };
  const { refName, sliceName } = init;
  const { names, namesOfSlice } = sliceNamesOf(lowerlize(refName), sliceName);
  const { pageKey } = usePathCtx();
  const activity = usePageActivity();
  const isLeaving = useContext(pageLeavingContext) && activity === "prev";
  const [claim] = useState(() => new SliceClaim(init, pageKey));
  const modelList = storeUse[namesOfSlice.modelList]() as DataList<Light>;
  const modelListLoading = storeUse[namesOfSlice.modelListLoading]() as string | boolean;
  const isRefreshing = storeUse[namesOfSlice.isRefreshingOfModel]({ agent: false }) as boolean;
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const turn = useTurn(((init as DynamicRecord)[names.modelInitAt] as Date).getTime(), people, claim.readFor);
  const paging = useSlicePaging(init, true, turn);
  const { loaded, initView, viewSignature } = paging;
  const initQueryArgs = (init as DynamicRecord)[names.queryArgsOfModel] as object[];
  const initWindow = useMemo(
    () => (loaded ? null : windowOfInit(init, pageKey === undefined ? undefined : asker)),
    [viewSignature],
  );

  useEffect(() => {
    if (initView) claim.follow(initView);
    if (loaded || !initWindow) return;
    const isPassedOn = paging.markLoaded();
    if (claim.waits(initWindow, activity)) return;
    const chosen = claim.ticksIn(initWindow.list);
    claim.seeded(initWindow, activity, people);
    if (isOfAnother(initWindow)) {
      claim.readAnew(initWindow);
      return;
    }
    //? A replayed payload is read again below in any case, and asking about its rows as well could cost a third read.
    if (!isRscNavigationFromCache()) LiveReads.seed(init, initWindow.list);
    //? What the former person selected goes with their rows, as where the store reads those of the next one.
    const unticked = isPassedOn ? { [namesOfSlice.modelSelection]: new DataList() } : {};
    st.set({ ...storePatchOf(init, { ...initWindow, chosen }), ...unticked });
  }, [viewSignature]);

  // A no-op without `.live()`. Follows the store's args, not `init` (a browser filter changes only the store), read
  // inside the effect because the hydration effect above runs first in the same commit.
  const queryArgsSignature = JSON.stringify(storeUse[namesOfSlice.queryArgsOfModel]());
  // The server is asked about the rows on screen as the room opens, so those put back are read before.
  const awaitsRoom = !!putBackOf(modelList)?.awaitsRoom;
  useEffect(() => {
    if (awaitsRoom) return;
    void storeDo[namesOfSlice.watchLiveModel](storeGet<object[]>()[namesOfSlice.queryArgsOfModel] ?? initQueryArgs);
    return () => {
      void storeDo[namesOfSlice.watchLiveModel](null);
    };
  }, [viewSignature, queryArgsSignature, awaitsRoom]);

  const limitOfModel = storeUse[namesOfSlice.limitOfModel]() as number;
  const pageOfModel = storeUse[namesOfSlice.pageOfModel]() as number;
  const sortOfModel = storeUse[namesOfSlice.sortOfModel]({ agent: false }) as string;
  useGrowingWindow(init, () => claim.holds);
  useEffect(() => claim.show(redraw), []);
  useEffect(() => {
    claim.sync(activity);
  }, [activity, queryArgsSignature, pageOfModel, limitOfModel, sortOfModel]);

  useEffect(() => {
    if (!claim.holds) return;
    // The navigation cache replays an earlier visit's payload with no TTL, and no live room kept those rows current.
    const seededFromReplay = !loaded && isRscNavigationFromCache();
    const initAt = storeGet<Date>()[namesOfSlice.modelInitAt];
    const isOwed = () => {
      const modelStaleAt = storeGet<Date>()[namesOfSlice.modelStaleAt];
      const staleThreshold = Math.max(modelStaleAt.getTime(), staleTime === undefined ? 0 : Date.now() - staleTime);
      const modelInitAt = storeGet<Date>()[namesOfSlice.modelInitAt];
      const isStale = modelInitAt.getTime() < staleThreshold || (seededFromReplay && modelInitAt === initAt);
      return isStale && !storeGet<boolean>()[namesOfSlice.modelListLoading];
    };
    if (!isOwed()) return;
    const refresh = () => storeDo[namesOfSlice.refreshModel]({ invalidate: true, untilAnswered: true });
    const stale = owedRead(namesOfSlice.modelList, refresh, isOwed);
    void stale.run();
    return stale.stop;
  }, [viewSignature]);

  const kept = loaded ? claim.keptAt(activity, isLeaving) : initWindow && drawnOf(init, initWindow);
  const shownList = (kept?.list ?? modelList) as DataList<Light>;
  const putBack = putBackOf(shownList);
  const isFailed = !!putBack?.isTold && !modelListLoading;
  return {
    claim,
    paging: kept ? { ...paging, ...pagingOf(kept) } : paging,
    shownList,
    isKept: loaded && !!kept,
    modelListLoading,
    isRefreshing,
    unread: isUnread(shownList)
      ? { failure: isFailed ? (putBack.failure ?? "base.loadFailed") : null, retry: () => claim.retry() }
      : null,
  };
};
