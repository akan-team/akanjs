"use client";
import { lowerlize } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { useContext, useEffect } from "react";
import { useModelState } from "../namedStore";
import { readsBackContext } from "../readsBackContext";
import { sliceNamesOf } from "../sliceNamesOf";

/** Keeps the oldest row where the person reads back: dropped for each new one, it would move the text under their eyes. */
export const useGrowingWindow = (slice: Pick<SliceMeta, "refName" | "sliceName">, isShown: () => boolean) => {
  const { namesOfSlice } = sliceNamesOf(lowerlize(slice.refName), slice.sliceName);
  const readsBack = useContext(readsBackContext);
  const isCumulative = useModelState(namesOfSlice, "isCumulativeOfModel", { agent: false });
  const limit = useModelState(namesOfSlice, "limitOfModel", { agent: false });
  const page = useModelState(namesOfSlice, "pageOfModel", { agent: false });
  const isSliding = !isCumulative && limit > 0 && page === 1;
  useEffect(() => {
    if (readsBack && isSliding && isShown()) st.set({ [namesOfSlice.isCumulativeOfModel]: true });
  }, [readsBack, isSliding]);
};
