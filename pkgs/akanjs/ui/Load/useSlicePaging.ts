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

/** `isSeeding` is for the list, which takes no rows for its own while they are read again. A pager only follows them. */
export const useSlicePaging = (source: Pick<SliceMeta, "refName" | "sliceName">, isSeeding = false) => {
  const model = lowerlize(source.refName);
  const { names, namesOfSlice } = sliceNamesOf(model, source.sliceName);
  const init = names.modelInitAt in source ? (source as DynamicRecord) : null;
  const loadedView = useRef<unknown[]>([]);
  const modelListLoading = useModelState(namesOfSlice, "modelListLoading");
  const modelInsight = useModelState(namesOfSlice, "modelInsight");
  const limitOfModel = useModelState(namesOfSlice, "limitOfModel");
  const pageOfModel = useModelState(namesOfSlice, "pageOfModel");
  const hasMoreOfModel = useModelState(namesOfSlice, "hasMoreOfModel");

  const initView = init && [
    init[names.queryArgsOfModel],
    init[names.pageOfModel],
    init[names.limitOfModel],
    init[names.sortOfModel],
  ];
  if (init && initView) {
    const storeView = [
      modelStateNow(namesOfSlice, "queryArgsOfModel"),
      modelStateNow(namesOfSlice, "pageOfModel"),
      modelStateNow(namesOfSlice, "limitOfModel"),
      modelStateNow(namesOfSlice, "sortOfModel"),
    ];
    // The page a reader turned to stands under the view the route gave last; another view has rows of its own.
    const routed = globalThis.__AKAN_SLICE_CLAIMS__?.holders.get(source.sliceName)?.routed;
    const isMoved = !!routed && !routed.some((view) => isQueryEqual(view, initView));
    const inStore =
      !(isSeeding && modelListLoading) &&
      (isMoved || modelListLoading ? isQueryEqual(storeView, initView) : isQueryEqual(storeView[0], initView[0])) &&
      modelStateNow(namesOfSlice, "modelInitAt").getTime() >= (init[names.modelInitAt] as Date).getTime();
    if (inStore) loadedView.current = initView;
  }
  // Keyed on the view, not the mount: one slice store serves every route, and a route change swaps `init` in place.
  const loaded = !initView || isQueryEqual(loadedView.current, initView);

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
    initView,
    viewSignature: JSON.stringify(initView),
    markLoaded: () => {
      if (initView) loadedView.current = initView;
    },
    page: from ? (from[names.pageOfModel] as number) : pageOfModel,
    limit,
    total,
    lastPage,
    paged: lastPage > 1,
    hasMore: from ? (from[names.hasMoreOfModel] as boolean) : hasMoreOfModel,
  };
};
