"use client";
import type { DataList } from "akanjs/base";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { sliceNamesOf } from "../sliceNamesOf";

export const useSliceList = <Light extends { id: string }>({ refName, sliceName }: SliceMeta) => {
  const storeUse = st.use as { [key: string]: () => unknown };
  const { namesOfSlice } = sliceNamesOf(refName, sliceName);
  return {
    namesOfSlice,
    initModel: (st.do as unknown as { [key: string]: (...args: unknown[]) => Promise<void> })[namesOfSlice.initModel],
    modelList: storeUse[namesOfSlice.modelList]() as DataList<Light>,
    modelListLoading: storeUse[namesOfSlice.modelListLoading]() as string | boolean,
  };
};
