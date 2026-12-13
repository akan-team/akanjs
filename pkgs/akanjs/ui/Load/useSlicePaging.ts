"use client";
import { type DynamicRecord, isQueryEqual, lowerlize } from "akanjs/common";
import type { BaseInsight } from "akanjs/constant";
import { st } from "akanjs/store";
import { useRef } from "react";
import { sliceNamesOf } from "../sliceNamesOf";

interface PagingSource {
  refName: string;
  sliceName: string;
}

const lastPageOf = (total: number, limit: number) => (limit > 0 ? Math.max(Math.ceil(total / limit), 1) : 1);

export const useSlicePaging = (source: PagingSource) => {
  const storeUse = st.use as { [key: string]: () => unknown };
  const storeGet = st.get as unknown as <T>() => { [key: string]: T };
  const model = lowerlize(source.refName);
  const { names, namesOfSlice } = sliceNamesOf(model, source.sliceName);
  const init = names.modelInitAt in source ? (source as unknown as DynamicRecord) : null;
  const loadedQueryArgs = useRef<object[] | null>(null);
  const modelListLoading = storeUse[namesOfSlice.modelListLoading]() as string | boolean;
  const modelInsight = storeUse[namesOfSlice.modelInsight]() as BaseInsight;
  const limitOfModel = storeUse[namesOfSlice.limitOfModel]() as number;
  const pageOfModel = storeUse[namesOfSlice.pageOfModel]() as number;
  const hasMoreOfModel = storeUse[namesOfSlice.hasMoreOfModel]() as boolean;

  const initQueryArgs = init ? (init[names.queryArgsOfModel] as object[]) : null;
  if (init && initQueryArgs) {
    const inStore =
      !modelListLoading &&
      isQueryEqual(storeGet<object[]>()[namesOfSlice.queryArgsOfModel], initQueryArgs) &&
      storeGet<Date>()[namesOfSlice.modelInitAt].getTime() >= (init[names.modelInitAt] as Date).getTime();
    if (inStore) loadedQueryArgs.current = initQueryArgs;
  }
  // Keyed on the args, not the mount: one slice store serves every route, and a route change swaps `init` in place.
  const loaded =
    !init || (!!loadedQueryArgs.current && !!initQueryArgs && isQueryEqual(loadedQueryArgs.current, initQueryArgs));

  const from = loaded || !init ? null : init;
  // `{ insight: false }` skips the aggregate query, so the rows in hand are the whole count there is.
  const total = from
    ? ((from[names.modelObjInsight] as BaseInsight | null)?.count ?? (from[names.modelObjList] as unknown[]).length)
    : modelInsight.count;
  const limit = from ? (from[names.limitOfModel] as number) : limitOfModel;
  const lastPage = lastPageOf(total, limit);
  return {
    model,
    names: namesOfSlice,
    loaded,
    markLoaded: () => {
      loadedQueryArgs.current = initQueryArgs;
    },
    page: from ? (from[names.pageOfModel] as number) : pageOfModel,
    limit,
    total,
    lastPage,
    paged: lastPage > 1,
    hasMore: from ? (from[names.hasMoreOfModel] as boolean) : hasMoreOfModel,
  };
};
