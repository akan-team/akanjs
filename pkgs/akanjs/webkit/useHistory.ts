"use client";
import type { History, Location } from "akanjs/client";
import { useCallback, useRef } from "react";
import { PageArrival } from "../client/pageArrival";
import { keepRecent } from "../common/keepRecent";
import { isScrolledHere, landInstance } from "./csrTurn";

//? A move sets two at most, and no browser goes back further than 100 entries.
const KEPT_HREFS = 200;

export interface setForwardOptions {
  type: "push" | "replace" | "popForward";
  location: Location;
  scrollTop?: number;
  scrollToTop?: boolean;
  staysInPlace?: boolean;
  /** The browser has gone to an address nothing was drawn ahead for. */
  isUndrawn?: boolean;
}

export interface setBackOptions {
  type: "back" | "popBack";
  location: Location;
  scrollTop?: number;
  scrollToTop?: boolean;
}

export const useHistory = (
  locations: Location[] = [],
  { idx = 0, dormant }: { idx?: number; dormant?: Set<string> } = {},
) => {
  const history = useRef<History>({
    type: "initial",
    locations,
    scrollMap: new Map(),
    idxMap: new Map(locations.map((location, idx) => [location.href, idx])),
    //? The page a session opens on is cached like any page reached later; left out, it unmounts two steps away.
    cachedLocationMap: new Map(
      locations
        .filter((location) => location.pathRoute.pageState.cache)
        .map((location) => [location.pathRoute.path, location]),
    ),
    idx,
    ...(dormant ? { dormant } : {}),
  });
  const keepScroll = (location: Location, scrollTop: number) => {
    if (isScrolledHere(location)) keepRecent(history.current.scrollMap, location.href, scrollTop, KEPT_HREFS);
  };
  const setHistoryForward = useCallback((move: setForwardOptions) => {
    const { type, location, scrollTop = 0, scrollToTop = false, isUndrawn = type === "popForward" } = move;
    const currentLocation = history.current.locations[history.current.idx] as Location | undefined;
    PageArrival.leave(type === "replace" ? undefined : currentLocation?.entryId);
    if (currentLocation) keepScroll(currentLocation, scrollTop);
    const { locations, idx } = history.current;
    const landed = type === "popForward" ? (locations[idx + 1] as Location | undefined) : location;
    if (currentLocation && landed) landInstance(currentLocation, landed, { isBack: false, isDrawnAhead: !isUndrawn });
    if (scrollToTop) keepRecent(history.current.scrollMap, location.href, 0, KEPT_HREFS);
    if (location.hash && type !== "popForward") history.current.scrollMap.delete(location.href);
    if (move.staysInPlace) keepRecent(history.current.scrollMap, location.href, scrollTop, KEPT_HREFS);
    history.current.type = "forward";
    keepRecent(history.current.idxMap, location.href, history.current.idx, KEPT_HREFS);
    if (type === "push")
      history.current.locations = [...history.current.locations.slice(0, history.current.idx + 1), location];
    else if (type === "replace")
      history.current.locations = history.current.locations.toSpliced(history.current.idx, 1, location);
    if (location.pathRoute.pageState.cache) history.current.cachedLocationMap.set(location.pathRoute.path, location);
    if (type === "push" || type === "popForward") history.current.idx++;
  }, []);
  /** Puts pages under the one just moved to, which the visitor meets only on the way back. */
  const setHistoryUnder = useCallback((under: Location[]) => {
    const { locations, idx, idxMap } = history.current;
    history.current.locations = [...locations.slice(0, idx), ...under, locations[idx]];
    history.current.idx = idx + under.length;
    keepRecent(idxMap, locations[idx].href, history.current.idx, KEPT_HREFS);
  }, []);
  const setHistoryBack = useCallback(({ location, scrollTop = 0, scrollToTop = false }: setBackOptions) => {
    const prevLocation = history.current.locations[history.current.idx - 1] as Location | undefined;
    //? Two backs in one leave may both arrive here, and a frame with no page under it to draw is a blank app.
    if (!prevLocation) return;
    PageArrival.leave(location.entryId);
    if (scrollToTop) keepRecent(history.current.scrollMap, prevLocation.href, 0, KEPT_HREFS);
    history.current.type = "back";
    keepScroll(location, scrollTop);
    landInstance(location, prevLocation, { isBack: true, isDrawnAhead: false });
    keepRecent(history.current.idxMap, location.href, history.current.idx, KEPT_HREFS);
    if (location.pathRoute.pageState.cache) history.current.cachedLocationMap.set(location.pathRoute.path, location);
    history.current.idx--;
  }, []);
  //? A popstate that skips entries — a long-press back menu, history.go(-n) — lands several entries away at once.
  const setHistoryJump = useCallback((idx: number, scrollTop = 0) => {
    const currentLocation = history.current.locations[history.current.idx] as Location | undefined;
    PageArrival.leave(currentLocation?.entryId);
    if (currentLocation) keepScroll(currentLocation, scrollTop);
    const isBack = idx < history.current.idx;
    if (currentLocation) landInstance(currentLocation, history.current.locations[idx], { isBack, isDrawnAhead: false });
    history.current.type = isBack ? "back" : "forward";
    history.current.idx = idx;
  }, []);
  const getNextLocation = useCallback(() => {
    return (history.current.locations[history.current.idx + 1] ?? null) as Location | null;
  }, []);
  const getCurrentLocation = useCallback(() => {
    return history.current.locations[history.current.idx];
  }, []);
  const getPrevLocation = useCallback(() => {
    return (history.current.locations[history.current.idx - 1] ?? null) as Location | null;
  }, []);
  /** Where the visitor left the page; `null` for one that opens at the section its address names. */
  const getScrollTop = useCallback(
    (location: Location) => history.current.scrollMap.get(location.href) ?? (location.hash ? null : 0),
    [],
  );

  return {
    history,
    setHistoryForward,
    setHistoryUnder,
    setHistoryBack,
    setHistoryJump,
    getNextLocation,
    getCurrentLocation,
    getPrevLocation,
    getScrollTop,
  };
};
