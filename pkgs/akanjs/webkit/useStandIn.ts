"use client";
import type { Location } from "akanjs/client";
import { type ReactNode, useEffect, useLayoutEffect, useReducer, useRef } from "react";
import { CsrStandIn } from "./CsrStandIn";
import { previousPageStaysMs } from "./previousPageStays";
import type { RenderedRoute } from "./RenderLayer";

interface ShownLayer {
  value: ReactNode;
  fulfilled: boolean;
  /** The entry whose props a sync layer still draws, `null` where it draws none. */
  propsOf: string | null | undefined;
  /** A notice is up in its place. */
  isReplaced: boolean;
  isPage: boolean;
}

/**
 * Whether a layer of a page mounted once for all its addresses (`remount: false`) still draws another of them than the
 * one it is on, whose render is out: as long as the page before may stay, and not where it has made way already.
 */
export const useStandIn = (
  location: Location | undefined,
  run: RenderedRoute | null,
  { value, fulfilled, propsOf, isReplaced, isPage }: ShownLayer,
) => {
  const { entryId, pathRoute } = location ?? {};
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const drawnFor = useRef<string | undefined>(undefined);
  const goneFor = useRef<string | undefined>(undefined);
  if (run && fulfilled) drawnFor.current = run.entryId;
  const isOutdated =
    propsOf === null
      ? !!run && !fulfilled && !run.standing && !!value && drawnFor.current !== run.entryId
      : propsOf !== entryId;
  const standsIn = pathRoute?.pageState?.remount === false && isOutdated;
  const staysMs = pathRoute && standsIn ? previousPageStaysMs({ pathRoute }) : 0;
  if (isReplaced || (standsIn && (staysMs === 0 || run?.isHanded))) goneFor.current = entryId;
  const isOver = standsIn && goneFor.current === entryId;
  useEffect(() => {
    if (!standsIn || isOver || staysMs === Number.POSITIVE_INFINITY) return;
    const timer = setTimeout(() => {
      goneFor.current = entryId;
      redraw();
    }, staysMs);
    return () => clearTimeout(timer);
  }, [standsIn, isOver, entryId]);
  useLayoutEffect(
    () => (standsIn && isPage && entryId ? CsrStandIn.begin(entryId) : undefined),
    [standsIn, isPage, entryId],
  );
  return { standsIn, isOver };
};
