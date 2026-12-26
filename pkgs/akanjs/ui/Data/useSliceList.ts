"use client";
import type { DataList } from "akanjs/base";
import type { SliceMeta } from "akanjs/fetch";
import { namedStore, useModelState } from "../namedStore";
import { sliceNamesOf } from "../sliceNamesOf";

export const useSliceList = <Light extends { id: string }>(slice: SliceMeta) => {
  const { namesOfSlice } = sliceNamesOf(slice.refName, slice.sliceName);
  return {
    modelList: namedStore.use[namesOfSlice.modelList]() as DataList<Light>,
    modelListLoading: useModelState(namesOfSlice, "modelListLoading"),
    isRefreshing: useModelState(namesOfSlice, "isRefreshingOfModel", { agent: false }),
  };
};
