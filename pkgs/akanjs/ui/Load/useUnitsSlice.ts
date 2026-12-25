"use client";
import { DataList } from "akanjs/base";
import { isRscNavigationFromCache, usePathCtx } from "akanjs/client";
import { type DynamicRecord, lowerlize } from "akanjs/common";
import type { BaseInsight } from "akanjs/constant";
import { ConstantRegistry, withSharedInstances } from "akanjs/constant";
import type { ServerInit } from "akanjs/fetch";
import { st } from "akanjs/store";
import { usePageActivity } from "akanjs/webkit";
import { useEffect, useMemo, useState } from "react";
import { LiveReads } from "../../fetch/client/liveReads";
import { owedRead } from "../../store/owedRead";
import { sliceNamesOf } from "../sliceNamesOf";
import { SliceClaim } from "./sliceClaim";
import { useSlicePaging } from "./useSlicePaging";

export const useUnitsSlice = <RefName extends string, Light extends { id: string }>(
  init: ServerInit<RefName, Light>,
  staleTime?: number,
) => {
  const storeUse = st.use as { [key: string]: (option?: { agent?: boolean }) => unknown };
  const storeDo = st.do as unknown as { [key: string]: (...args: any[]) => Promise<void> };
  const storeGet = st.get as unknown as <T>() => { [key: string]: T };
  const { refName, sliceName } = init;
  const modelName = lowerlize(refName);
  const cnst = ConstantRegistry.getDatabase(refName);
  const { names, namesOfSlice } = sliceNamesOf(modelName, sliceName);
  const { pageKey } = usePathCtx();
  const activity = usePageActivity();
  const [claim] = useState(() => new SliceClaim(init, pageKey));
  const modelList = storeUse[namesOfSlice.modelList]() as DataList<Light>;
  const modelListLoading = storeUse[namesOfSlice.modelListLoading]() as string | boolean;
  const isRefreshing = storeUse[namesOfSlice.isRefreshingOfModel]({ agent: false }) as boolean;
  const initQueryArgs = (init as DynamicRecord)[names.queryArgsOfModel] as object[];
  const initModelInitAt = (init as DynamicRecord)[names.modelInitAt] as Date;
  const initHasMoreOfModel = (init as DynamicRecord)[names.hasMoreOfModel] as boolean;
  const initSignature = JSON.stringify(initQueryArgs);
  const paging = useSlicePaging(init);
  const { loaded } = paging;
  const modelInitList = useMemo<DataList<Light>>(() => {
    if (loaded) return modelList;
    const initModelObjList = (init as DynamicRecord)[names.modelObjList] as Light[];
    return new DataList<Light>(
      withSharedInstances(() => initModelObjList.map((model) => new cnst.light().set(model) as unknown as Light)),
    );
  }, [initSignature]);

  useEffect(() => {
    if (loaded) return;
    const modelObjInsight = (init as DynamicRecord)[names.modelObjInsight] as BaseInsight | null;
    // `{ insight: false }` skips the aggregate query, so the rows in hand are the whole count there is to seed.
    const insight = new cnst.insight().set(
      modelObjInsight ?? { count: modelInitList.length },
    ) as unknown as BaseInsight;
    const initPageOfModel = (init as DynamicRecord)[names.pageOfModel] as number;
    const initLastPageOfModel = (init as DynamicRecord)[names.lastPageOfModel] as number;
    const initLimitOfModel = (init as DynamicRecord)[names.limitOfModel] as number;
    const initQueryArgsOfModel = (init as DynamicRecord)[names.queryArgsOfModel] as object[];
    const initSortOfModel = (init as DynamicRecord)[names.sortOfModel] as string;
    //? A replayed payload is read again below in any case, and asking about its rows as well could cost a third read.
    if (!isRscNavigationFromCache()) LiveReads.seed(init, modelInitList);
    st.set({
      [namesOfSlice.modelList]: modelInitList,
      [namesOfSlice.modelInitList]: modelInitList,
      [namesOfSlice.modelInitAt]: initModelInitAt,
      [namesOfSlice.modelListLoading]: false,
      [namesOfSlice.modelInsight]: insight,
      [namesOfSlice.hasInsightOfModel]: modelObjInsight !== null,
      [namesOfSlice.pageOfModel]: initPageOfModel,
      [namesOfSlice.lastPageOfModel]: initLastPageOfModel,
      [namesOfSlice.limitOfModel]: initLimitOfModel,
      // The route rendered one window, so what the store accumulated under previous args is off screen.
      [namesOfSlice.hasMoreOfModel]: initHasMoreOfModel,
      [namesOfSlice.isCumulativeOfModel]: false,
      [namesOfSlice.queryArgsOfModel]: initQueryArgsOfModel,
      [namesOfSlice.sortOfModel]: initSortOfModel,
    });
    paging.markLoaded();
    claim.seeded(initQueryArgsOfModel);
  }, [initSignature]);

  // A no-op without `.live()`. Follows the store's args, not `init` (a browser filter changes only the store), read
  // inside the effect because the hydration effect above runs first in the same commit.
  const queryArgsSignature = JSON.stringify(storeUse[namesOfSlice.queryArgsOfModel]());
  useEffect(() => {
    void storeDo[namesOfSlice.watchLiveModel](storeGet<object[]>()[namesOfSlice.queryArgsOfModel] ?? initQueryArgs);
    return () => {
      void storeDo[namesOfSlice.watchLiveModel](null);
    };
  }, [initSignature, queryArgsSignature]);

  const limitOfModel = storeUse[namesOfSlice.limitOfModel]() as number;
  const pageOfModel = storeUse[namesOfSlice.pageOfModel]() as number;
  const sortOfModel = storeUse[namesOfSlice.sortOfModel]({ agent: false }) as string;
  useEffect(() => claim.show(), []);
  useEffect(() => {
    claim.sync(activity);
  }, [activity, queryArgsSignature, pageOfModel, limitOfModel, sortOfModel]);

  useEffect(() => {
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
  }, [initSignature]);

  return { paging, modelList, modelListLoading, isRefreshing, modelInitList };
};
