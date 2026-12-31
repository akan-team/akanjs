"use client";
import { type DynamicRecord, isQueryEqual, lowerlize } from "akanjs/common";
import type { BaseInsight } from "akanjs/constant";
import type { SliceMeta } from "akanjs/fetch";
import { useRef } from "react";
import { modelStateNow, useModelState } from "../namedStore";
import { sliceNamesOf } from "../sliceNamesOf";
import type { SliceWindow } from "./sliceWindow";

/** The page numbers of a window that is not the one in the slice. */
export const pagingOf = ({
  page,
  limit,
  counted,
  hasMore,
}: Pick<SliceWindow, "page" | "limit" | "counted" | "hasMore">) => {
  const lastPage = lastPageOf(counted.count, limit);
  return { page, limit, total: counted.count, lastPage, paged: lastPage > 1, hasMore };
};

const lastPageOf = (total: number, limit: number) => (limit > 0 ? Math.max(Math.ceil(total / limit), 1) : 1);

export const useSlicePaging = (source: Pick<SliceMeta, "refName" | "sliceName">) => {
  const model = lowerlize(source.refName);
  const { names, namesOfSlice } = sliceNamesOf(model, source.sliceName);
  const init = names.modelInitAt in source ? (source as DynamicRecord) : null;
  const loadedQueryArgs = useRef<object[] | null>(null);
  const modelListLoading = useModelState(namesOfSlice, "modelListLoading");
  const modelInsight = useModelState(namesOfSlice, "modelInsight");
  const limitOfModel = useModelState(namesOfSlice, "limitOfModel");
  const pageOfModel = useModelState(namesOfSlice, "pageOfModel");
  const hasMoreOfModel = useModelState(namesOfSlice, "hasMoreOfModel");

  const initQueryArgs = init ? (init[names.queryArgsOfModel] as object[]) : null;
  if (init && initQueryArgs) {
    const inStore =
      !modelListLoading &&
      isQueryEqual(modelStateNow(namesOfSlice, "queryArgsOfModel"), initQueryArgs) &&
      modelStateNow(namesOfSlice, "modelInitAt").getTime() >= (init[names.modelInitAt] as Date).getTime();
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
