"use client";
import type { Location } from "akanjs/client";
import { useEffect, useLayoutEffect } from "react";
import { CsrInstances } from "./CsrInstances";
import { CsrPageReadiness } from "./csrPageReadiness";
import { CsrSlide } from "./csrSlide";
import { FragmentLanding } from "./FragmentLanding";
import { previousPageStaysLandedMs } from "./previousPageStays";
import type { CsrLocationState } from "./useCsrLocationState";
import type { CsrRefs } from "./useCsrRefs";

interface CsrLandingMove {
  isBack: boolean;
  /** The page was drawn ahead of the move, for as long as the one before may stay. */
  isDrawnAhead: boolean;
}

export const landInstance = (from: Location, to: Location, { isBack, isDrawnAhead }: CsrLandingMove) => {
  if (!CsrInstances.takesOver(from, to)) return CsrInstances.land(from, to, { isInPlace: false, isDrawn: true });
  const mayStay = previousPageStaysLandedMs(to) > 0 && CsrPageReadiness.isOnScreen(CsrInstances.shownAt(from));
  CsrInstances.land(from, to, {
    isInPlace: isBack ? CsrSlide.motionOf(from) === "none" : CsrSlide.comesInPlace(to),
    isDrawn: isDrawnAhead || !mayStay,
  });
};

/** Whether the page of `location` is what the visitor has scrolled, and not the one before it or its loading view. */
export const isScrolledHere = (location: Location) =>
  !CsrInstances.stays(location) || (CsrPageReadiness.isOnScreen(location) && !FragmentLanding.isShort(location));

/** Turns the page on screen to the address gone back to, once it is drawn or the one before has stayed long enough. */
export const useCsrTurn = ({ setLocationState }: CsrLocationState) => {
  const { turn } = CsrInstances;
  useEffect(() => {
    if (!turn) return;
    const { to, startedAt } = turn;
    const finish = () => {
      if (CsrInstances.turn !== turn) return;
      CsrInstances.finishTurn();
      setLocationState((current) => ({ ...current }));
    };
    const unwatch = CsrPageReadiness.onceShutOut(to, finish);
    const drop = to.entryId ? CsrPageReadiness.onceDrawn(to.entryId, finish) : undefined;
    const timer = setTimeout(finish, startedAt + previousPageStaysLandedMs(to) - Date.now());
    return () => {
      unwatch();
      drop?.();
      clearTimeout(timer);
    };
  }, [turn]);
};

/**
 * Puts an address at its own place before it is painted: a page that stays mounted was scrolled to that of the one
 * before in the very same scroller, and one drawn ahead stands at its top.
 */
export const useCsrPlace = ({ pageContentRef }: CsrRefs, { location, getScrollTop }: CsrLocationState) => {
  useLayoutEffect(() => CsrInstances.show(location), [location.entryId]);
  useLayoutEffect(() => {
    FragmentLanding.end();
    const { current: content } = pageContentRef;
    if (!content) return;
    const scrollTop = getScrollTop(location);
    if (scrollTop !== null || CsrInstances.stays(location)) content.scrollTop = scrollTop ?? 0;
    if (scrollTop === null) FragmentLanding.scrollTo(content, location.hash);
  }, [location.href]);
};
