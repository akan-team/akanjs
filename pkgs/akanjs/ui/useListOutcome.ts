"use client";
import { usePage } from "akanjs/client";
import { lowerlize } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { useEffect, useRef } from "react";
import { announce } from "./announce";
import { useModelState } from "./namedStore";
import { sliceNamesOf } from "./sliceNamesOf";

interface ListOutcome {
  page: number;
  lastPage: number;
  total: number;
  /** Off while the rows drawn are not those of the slice. */
  isFollowed?: boolean;
}

/** Tells a screen reader what a search, a filter, a sort or a turn of the page left in the list, which is only drawn. */
export const useListOutcome = (
  slice: Pick<SliceMeta, "refName" | "sliceName">,
  { page, lastPage, total, isFollowed = true }: ListOutcome,
) => {
  const { l } = usePage();
  const { namesOfSlice } = sliceNamesOf(lowerlize(slice.refName), slice.sliceName);
  const queryArgs = useModelState(namesOfSlice, "queryArgsOfModel", { agent: false });
  const sort = useModelState(namesOfSlice, "sortOfModel", { agent: false });
  const isLoading = !!useModelState(namesOfSlice, "modelListLoading", { agent: false });
  const isRead = useModelState(namesOfSlice, "modelInitAt", { agent: false }).getTime() > 0;
  const view = JSON.stringify([queryArgs, sort, page]);
  const told = useRef<{ view: string; pathname: string } | null>(null);
  useEffect(() => {
    if (!isFollowed || isLoading || !isRead) return;
    const was = told.current;
    const { pathname } = window.location;
    told.current = { view, pathname };
    //? Another page is told by its title.
    if (!was || was.view === view || was.pathname !== pathname) return;
    announce(
      [l("base.listFound", { total }), ...(lastPage > 1 ? [l("base.pageOf", { page, lastPage })] : [])].join(", "),
    );
  }, [view, isFollowed, isLoading, isRead]);
};
