"use client";
import type { DataList } from "akanjs/base";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { sliceNamesOf } from "../sliceNamesOf";

export const useSliceList = <Light extends { id: string }>(slice: SliceMeta) => {
  const storeUse = st.use as { [key: string]: (option?: { agent?: boolean }) => unknown };
  const { namesOfSlice } = sliceNamesOf(slice.refName, slice.sliceName);
  return {
    initModel: (st.do as unknown as { [key: string]: (...args: unknown[]) => Promise<void> })[namesOfSlice.initModel],
    modelList: storeUse[namesOfSlice.modelList]() as DataList<Light>,
    modelListLoading: storeUse[namesOfSlice.modelListLoading]() as string | boolean,
    isRefreshing: storeUse[namesOfSlice.isRefreshingOfModel]({ agent: false }) as boolean,
  };
};
