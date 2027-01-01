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
  /** Whether the rows are drawn in an order of the app's own, by which the last ones held may be on screen. */
  isSorted: boolean;
}

/** Keeps the oldest row where the person reads back: dropped for each new one, it would move the text under their eyes.
 *  Once they are back at the end, where new rows come in, those far above go, if any came since the list began to grow. */
export const GrowingWindow = ({ slice, isShown, box, isSorted }: GrowingWindowProps) => {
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
  //? A list that loads downward keeps what was loaded: its person goes on down from the top, by what they have seen.
  const isGrown = !!scroll?.reverse && !isSorted && isCumulative && isFirstPage && isCurrent;
  const oldestKept = useRef<string | null>(null);
  const known = useRef(new Set<string>());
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
    known.current = new Set(isCumulative ? rowsNow().map(({ id }) => id) : []);
  }, [isCumulative]);
  useEffect(() => {
    if (!scroll || !isGrown) return;
    const rows = new FarRows({
      scroll,
      box: () => box.current ?? scroll.around.current,
      hasNews: () => {
        const newest = rowsNow().at(0);
        return !!newest && isShown() && !known.current.has(newest.id);
      },
      held: () => rowsNow().length,
      keep: (share) => {
        const held = rowsNow();
        const size = Math.max(limit, Math.ceil(held.length * share));
        if (size >= held.length) return;
        const kept = held.slice(0, size);
        known.current = new Set(kept.map(({ id }) => id));
        st.set({
          [namesOfSlice.modelList]: new DataList(kept),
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
