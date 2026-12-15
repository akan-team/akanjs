"use client";
import { ShellState, usePathCtx } from "akanjs/client";
import { readRscShallowQuery, subscribeRscShallowQuery } from "../client/rscShallowQuery";
import { useTransitionStore } from "./useTransitionStore";

/**
 * This page's own location. `st.use.searchParams()` and its siblings follow the press: from it until the next page
 * draws they hold the address being loaded, which `usePendingNavigation()` also names. A page reads the one it was
 * drawn with here — a CSR page off screen, one being prepared or kept under the current one, and an SSR page, which
 * shows the query its server render used (sorted and stripped of tracking parameters on a route keyed on the sorted
 * query) or the one a shallow push, replace or back wrote over it, until the next page commits.
 */
export const usePageLocation = () => {
  const { location, followsRouter } = usePathCtx();
  const shallowQuery = useTransitionStore(subscribeRscShallowQuery, readRscShallowQuery);
  const pathname = ShellState.useSelect((state) => location?.pathname ?? state.pathname);
  const params = ShellState.useSelect((state) => location?.params ?? state.params);
  const drawnSearchParams: import("akanjs/store").BaseSearchParamsState = ShellState.useSelect(
    (state) => location?.searchParams ?? state.searchParams,
  );
  const searchParams = location && followsRouter && shallowQuery ? shallowQuery : drawnSearchParams;
  return { pathname, params, searchParams };
};
