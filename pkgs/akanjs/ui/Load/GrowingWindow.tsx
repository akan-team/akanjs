"use client";
import { DataList } from "akanjs/base";
import { lowerlize } from "akanjs/common";
import { MAX_PAGE_SIZE } from "akanjs/constant";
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
 *  Once they are back where new rows come in, those far from there go, if any came since the list began to grow. */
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
  const isGrown = !!scroll && !isSorted && isCumulative && isFirstPage && isCurrent;
  const oldestKept = useRef<string | null>(null);
  const known = useRef(new Set<string>());
  const far = useRef<FarRows | null>(null);
  const rowsNow = () => modelStateNow(namesOfSlice, "modelList").values as { id: string }[];
  /** How many rows were loaded: those known, whether or not they left since, and those loaded below them. */
  const loadedIn = (rows: { id: string }[]) => {
    const last = rows.findLastIndex(({ id }) => known.current.has(id));
    return Math.min(rows.length, known.current.size + (last < 0 ? 0 : rows.length - 1 - last));
  };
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
    //? It runs again as a page left for another comes back, and what came in until then was not loaded.
    if (isCumulative && known.current.size && !scroll?.reverse) return;
    known.current = new Set(isCumulative ? rowsNow().map(({ id }) => id) : []);
  }, [isCumulative]);
  useEffect(() => {
    if (!scroll || !isGrown) return;
    const rows = new FarRows({
      scroll,
      box: () => box.current ?? scroll.around.current,
      hasNews: () => {
        const held = rowsNow();
        const newest = held.at(0);
        if (!newest || !isShown()) return false;
        if (scroll.reverse) return !known.current.has(newest.id);
        return held.length - loadedIn(held) > MAX_PAGE_SIZE;
      },
      held: () => rowsNow().length,
      keep: (share) => {
        const held = rowsNow();
        //? A list that loads downward keeps as many as were loaded: its person goes on down from the top, by what they
        //? have seen, and only past so many new ones that they would not.
        const size = Math.max(limit, Math.ceil(held.length * share), scroll.reverse ? 0 : loadedIn(held));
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
