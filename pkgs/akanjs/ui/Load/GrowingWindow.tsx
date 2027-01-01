"use client";
import { DataList } from "akanjs/base";
import { lowerlize } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { usePageActivity } from "akanjs/webkit";
import { type RefObject, useContext, useEffect, useRef } from "react";
import { listScrollContext } from "../listScroll";
import { modelStateNow, useModelState } from "../namedStore";
import { sliceNamesOf } from "../sliceNamesOf";
import { FarRows } from "./farRows";

interface GrowingWindowProps {
  slice: Pick<SliceMeta, "refName" | "sliceName">;
  isShown: () => boolean;
  box: RefObject<Element | null>;
}

/** Keeps the oldest row where the person reads back: dropped for each new one, it would move the text under their eyes.
 *  Once they are back where new rows come in, those far from there go, if any came since the list began to grow. */
export const GrowingWindow = ({ slice, isShown, box }: GrowingWindowProps) => {
  const { namesOfSlice } = sliceNamesOf(lowerlize(slice.refName), slice.sliceName);
  const scroll = useContext(listScrollContext);
  const readsBack = !!scroll?.readsBack;
  const isCumulative = useModelState(namesOfSlice, "isCumulativeOfModel", { agent: false });
  const limit = useModelState(namesOfSlice, "limitOfModel", { agent: false });
  const page = useModelState(namesOfSlice, "pageOfModel", { agent: false });
  const pages = Math.floor(useModelState(namesOfSlice, "modelList", { agent: false }).length / (limit || 1));
  const isCurrent = usePageActivity() === "current";
  const isFirstPage = limit > 0 && page === 1;
  const isSliding = !isCumulative && isFirstPage;
  const isGrown = isCumulative && isFirstPage && isCurrent;
  const oldestKept = useRef<string | null>(null);
  const newestThen = useRef<string | null>(null);
  const far = useRef<FarRows | null>(null);
  const rowsNow = () => modelStateNow(namesOfSlice, "modelList").values as { id: string }[];
  useEffect(() => {
    if (!isShown()) return;
    const oldest = rowsNow().at(-1)?.id ?? null;
    if (readsBack && isSliding) {
      oldestKept.current = oldest;
      st.set({ [namesOfSlice.isCumulativeOfModel]: true });
    } else if (!readsBack && oldestKept.current) {
      if (isCumulative && oldest === oldestKept.current) st.set({ [namesOfSlice.isCumulativeOfModel]: false });
      oldestKept.current = null;
    }
  }, [readsBack, isSliding]);
  useEffect(() => {
    newestThen.current = isCumulative ? (rowsNow()[0]?.id ?? null) : null;
  }, [isCumulative]);
  useEffect(() => {
    if (!scroll || !isGrown) return;
    const rows = new FarRows({
      scroll,
      box: () => box.current ?? scroll.around.current,
      hasNews: () => isShown() && rowsNow()[0]?.id !== newestThen.current,
      keep: (share) => {
        const held = rowsNow();
        const size = Math.max(limit, Math.ceil(held.length * share));
        if (size >= held.length) return;
        newestThen.current = held[0].id;
        st.set({
          [namesOfSlice.modelList]: new DataList(held.slice(0, size)),
          [namesOfSlice.hasMoreOfModel]: true,
          [namesOfSlice.isCumulativeOfModel]: size > limit,
        });
      },
    });
    far.current = rows;
    return () => rows.stop();
  }, [isGrown, limit, !scroll]);
  useEffect(() => {
    if (isGrown) far.current?.ask();
  }, [isGrown, pages]);
  return null;
};
