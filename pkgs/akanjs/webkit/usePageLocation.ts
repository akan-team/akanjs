"use client";
import { ShellState, usePathCtx } from "akanjs/client";
import { isQueryEqual, parseSearchParams } from "akanjs/common";
import { useSyncExternalStore } from "react";
import { PendingNavigation } from "../client/pendingNavigation";

const documentSearchParams = typeof window !== "undefined" ? parseSearchParams(window.location.search) : {};
const isLoading = () => PendingNavigation.target() !== null;
const neverLoading = () => false;

/**
 * This page's own location. `st.use.searchParams()` and its siblings follow the press: from it until the next page
 * draws they hold the address being loaded, which `usePendingNavigation()` also names. A page reads the one it was
 * drawn with here — a CSR page off screen, one being prepared or kept under the current one, and an SSR page, which
 * keeps the query its server render used (sorted and stripped of tracking parameters on a route keyed on the sorted
 * query) and follows only a change of it that loads nothing: a shallow push or replace, a back between such entries.
 */
export const usePageLocation = () => {
  const { location, followsRouter } = usePathCtx();
  const loading = useSyncExternalStore(
    PendingNavigation.subscribe,
    location && followsRouter ? isLoading : neverLoading,
    neverLoading,
  );
  const pathname = ShellState.useSelect((state) => location?.pathname ?? state.pathname);
  const params = ShellState.useSelect((state) => location?.params ?? state.params);
  //? On an SSR page only the query moves without a render, so only it reads the store, and never while a navigation
  //? loads: the store took the next page's query at the press, and this page's props are still the last render's.
  const searchParams: import("akanjs/store").BaseSearchParamsState = ShellState.useSelect((state) => {
    if (!location) return state.searchParams;
    const followsQuery =
      followsRouter &&
      !loading &&
      typeof window !== "undefined" &&
      !isQueryEqual(state.searchParams, documentSearchParams) &&
      !isQueryEqual(state.searchParams, location.searchParams);
    return followsQuery ? state.searchParams : location.searchParams;
  });
  return { pathname, params, searchParams };
};
