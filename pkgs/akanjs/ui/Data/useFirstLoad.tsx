"use client";
import type { SliceMeta } from "akanjs/fetch";
import { useState } from "react";
import { isAnswered } from "../../common/answeredFailure";
import { LoadFailed } from "../Load/LoadFailed";
import { modelStateNow, namedStore, useModelState } from "../namedStore";
import { sliceNamesOf } from "../sliceNamesOf";

/** The load a list opens with, and what stands in the place of its rows once that one failed. */
export const useFirstLoad = (slice: SliceMeta, argsOf: () => unknown[]) => {
  const { namesOfSlice } = sliceNamesOf(slice.refName, slice.sliceName);
  const modelList = useModelState(namesOfSlice, "modelList", { agent: false });
  const modelListLoading = useModelState(namesOfSlice, "modelListLoading", { agent: false });
  const [failed, setFailed] = useState<{ error: unknown; list: unknown } | null>(null);
  const load = () => {
    void namedStore.do[namesOfSlice.initModel](...argsOf()).catch((error: unknown) => {
      setFailed({ error, list: modelStateNow(namesOfSlice, "modelList") });
      // One nobody was told of is a bug, and the page's error reports hear of it only uncaught.
      if (!isAnswered(error)) throw error;
    });
  };
  // Whatever loads the list next, a refresh or another filter, puts a new one in its place.
  const isFailed = failed?.list === modelList && !modelList.length && !modelListLoading;
  return { load, loadFailure: isFailed ? <LoadFailed error={failed.error} onRetry={load} /> : null };
};
