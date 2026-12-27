import { startTransition } from "react";
import { writeRscShallowQuery } from "../../client/rscShallowQuery";
import { RscSilence } from "./rscBody";
import { normalizeHref, RscClientCache } from "./rscClientCache";
import { RscDocumentLoad } from "./rscDocumentLoad";
import { RscFetchFailed, RscRedirectNavigationStarted, RscRouteNotFound } from "./rscMoveErrors";
import { RscMoveLine } from "./rscMoveLine";
import type { RscNavigation } from "./rscNavigation";
import { commitLatestRscNavigation, observeRscNavigationNode } from "./rscNavigationState";
import { fetchRscPage } from "./rscPageRequest";
import { resetAkanSegmentOutletPatches } from "./rscSegmentOutlet";
import type { RscThenable } from "./rscThenable";

/** Draws the page on screen again from the server, at the address the tab shows. */
export const refreshOf =
  (
    navigation: RscNavigation,
    setThenable: (thenable: RscThenable) => void,
  ): NonNullable<typeof globalThis.__AKAN_RSC_REFRESH__> =>
  async ({ replayed, buildId } = {}) => {
    const { caches, entries, requests, retry, screen } = navigation;
    const isRebuild = buildId !== undefined;
    //? Cutting the move would lose a press: a page refreshes unasked when its session renews or its screen differs.
    if (!isRebuild && requests.isLeaving(entries.renderedHref)) return await requests.oweRefresh();
    retry.asked({ replayed });
    const navId = requests.supersedeForRefresh();
    const target = normalizeHref(window.location.href);
    navigation.forgetPagesOfAnotherAccount();
    if (!replayed) {
      caches.clear();
      screen.forgetLayouts();
    }
    const silence = isRebuild ? undefined : new RscSilence();
    const failed = (error: unknown) => {
      if (!replayed && (isRebuild || !RscFetchFailed.leavesPage(error))) {
        if (RscDocumentLoad.start(target, true, error)) retry.settled();
        return;
      }
      console.warn(`[rscClient] ${target} stays as it was last rendered: ${String(error)}`);
      retry.failed();
    };
    try {
      const next = await fetchRscPage(navigation, target, {
        buildId,
        replaceOnRedirect: () => true,
        sendRouterState: false,
        navId,
        signal: requests.signalOf(navId, target),
        line: { silence },
        keepsPage: !isRebuild,
      });
      if (next.type === "redirected") return;
      if (next.type === "not-found") {
        retry.settled();
        if (replayed) {
          RscDocumentLoad.start(target, true, new RscRouteNotFound(target));
          return;
        }
        console.warn(`[rscClient] refresh target ${target} no longer resolves; keeping the current page`);
        return;
      }
      if (next.type === "patched") return;
      observeRscNavigationNode({
        cache: caches.pages,
        node: next.node,
        navId,
        getCurrentNavId: () => requests.navId,
        isExpectedNavigationError: (error) => error instanceof RscRedirectNavigationStarted,
        onLatestError: () => undefined,
      });
      // Awaited before committing so use() never suspends the root transition (see trackRscThenable).
      await next.node.thenable;
      //? Laid whole or not at all: a line that breaks after the first rows would put notices where the page was fine.
      if (!isRebuild) await retry.whole(next.node.thenable);
      const committed = commitLatestRscNavigation({
        cache: next.notFound ? undefined : caches.pages,
        href: target,
        thenable: next.node,
        maxEntries: RscClientCache.maxEntries,
        startTransition,
        commitThenable: (node) => {
          screen.isFromCache = false;
          resetAkanSegmentOutletPatches();
          setThenable(node.thenable);
          RscMoveLine.laidOver(node.thenable);
          entries.renderedHref = target;
          writeRscShallowQuery(null);
        },
        navId,
        getCurrentNavId: () => requests.navId,
      });
      if (!committed) return;
      if (next.notFound) navigation.showNotFound();
      else navigation.showPage(next.node);
      navigation.scroll.shownAt();
    } catch (error) {
      if (error instanceof RscRedirectNavigationStarted) return;
      if (navId === requests.navId) failed(error);
    } finally {
      silence?.end();
      requests.settle(navId);
    }
  };
