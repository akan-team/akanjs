"use client";
import { type RefObject, useEffect } from "react";
import { AheadRuns } from "./AheadRuns";
import type { RenderedRoute } from "./RenderLayer";

/** Keeps what a layer drawn ahead for `entryId` runs within reach of the page's instance on screen. */
export const useRunsAhead = (
  entryId: string | undefined,
  index: number,
  renderedRef: RefObject<RenderedRoute | null>,
) => {
  useEffect(() => (entryId ? AheadRuns.keep(entryId, index, renderedRef) : undefined), [entryId, index]);
  //? The layer it was made in lets go of it in the commit that hands it over.
  const run = renderedRef.current;
  useEffect(() => {
    if (run?.isHanded) run.owned = true;
  }, [run]);
};
