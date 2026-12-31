"use client";
import { lowerlize } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { useContext, useEffect, useRef } from "react";
import { modelStateNow, useModelState } from "../namedStore";
import { readsBackContext } from "../readsBackContext";
import { sliceNamesOf } from "../sliceNamesOf";

/** Keeps the oldest row where the person reads back: dropped for each new one, it would move the text under their eyes.
 *  Back at the end the list holds one page again, unless older rows were loaded meanwhile. */
export const useGrowingWindow = (slice: Pick<SliceMeta, "refName" | "sliceName">, isShown: () => boolean) => {
  const { namesOfSlice } = sliceNamesOf(lowerlize(slice.refName), slice.sliceName);
  const readsBack = useContext(readsBackContext);
  const isCumulative = useModelState(namesOfSlice, "isCumulativeOfModel", { agent: false });
  const limit = useModelState(namesOfSlice, "limitOfModel", { agent: false });
  const page = useModelState(namesOfSlice, "pageOfModel", { agent: false });
  const isSliding = !isCumulative && limit > 0 && page === 1;
  const oldestKept = useRef<string | null>(null);
  useEffect(() => {
    if (!isShown()) return;
    const oldest = modelStateNow(namesOfSlice, "modelList").values.at(-1)?.id ?? null;
    if (readsBack && isSliding) {
      oldestKept.current = oldest;
      st.set({ [namesOfSlice.isCumulativeOfModel]: true });
    } else if (!readsBack && oldestKept.current) {
      if (isCumulative && oldest === oldestKept.current) st.set({ [namesOfSlice.isCumulativeOfModel]: false });
      oldestKept.current = null;
    }
  }, [readsBack, isSliding]);
};
