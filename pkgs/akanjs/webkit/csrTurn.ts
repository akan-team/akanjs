"use client";
import type { Location } from "akanjs/client";
import { useEffect } from "react";
import { CsrInstances } from "./CsrInstances";
import { CsrPageReadiness } from "./csrPageReadiness";
import { CsrSlide } from "./csrSlide";
import { previousPageStaysMs } from "./previousPageStays";
import type { CsrLocationState } from "./useCsrLocationState";

interface CsrLandingMove {
  isBack: boolean;
  /** The page was drawn ahead of the move, for as long as the one before may stay. */
  isDrawnAhead: boolean;
}

export const landInstance = (from: Location, to: Location, { isBack, isDrawnAhead }: CsrLandingMove) => {
  if (!CsrInstances.takesOver(from, to)) return CsrInstances.land(from, to, { isInPlace: false, isDrawn: true });
  CsrInstances.land(from, to, {
    isInPlace: isBack ? CsrSlide.motionOf(from) === "none" : CsrSlide.comesInPlace(to),
    isDrawn: isDrawnAhead || previousPageStaysMs(to) <= 0,
  });
};

/** Whether the page of `location` is what the visitor has scrolled, and not the one before it or its loading view. */
export const isScrolledHere = (location: Location) =>
  !CsrInstances.stays(location) || !CsrPageReadiness.drawsLater(location) || CsrPageReadiness.isDrawn(location.entryId);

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
    const staysMs = startedAt + previousPageStaysMs(to) - Date.now();
    const timer = Number.isFinite(staysMs) ? setTimeout(finish, staysMs) : undefined;
    return () => {
      unwatch();
      drop?.();
      clearTimeout(timer);
    };
  }, [turn]);
};
