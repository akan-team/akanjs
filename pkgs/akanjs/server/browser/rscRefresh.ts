import { startTransition } from "react";
import { csrLocation } from "../../client/csrLocation";
import { writeRscShallowQuery } from "../../client/rscShallowQuery";
import { RscSilence } from "./rscBody";
import { normalizeHref, RscClientCache } from "./rscClientCache";
import { commitRscPatch } from "./rscClientPatch";
import { RscDocumentLoad } from "./rscDocumentLoad";
import { RscFetchFailed, RscRedirectNavigationStarted, RscRouteNotFound } from "./rscMoveErrors";
import { RscMoveLine } from "./rscMoveLine";
import type { RscNavigation } from "./rscNavigation";
import { commitLatestRscNavigation, observeRscNavigationNode } from "./rscNavigationState";
import { fetchRscPage, type RscPageAsked } from "./rscPageRequest";
import type { RscPageNode, RscPatched } from "./rscScreen";
import { resetAkanSegmentOutletPatches, whenAkanSegmentOutletDraws } from "./rscSegmentOutlet";
import type { RscThenable } from "./rscThenable";

type SetThenable = (thenable: RscThenable) => void;

/** False where the page read again alone cannot go under the layouts it was asked for. */
const laysReread = (
  navigation: RscNavigation,
  setThenable: SetThenable,
  { target, patch, base }: { target: string; patch: RscPatched; base: RscPageNode },
): boolean => {
  const { caches, entries, parked, screen } = navigation;
  const { thenable } = patch.patchedNode;
  if (!thenable || caches.hasFailed(base.thenable)) return false;
  const laid = commitRscPatch(target, patch, {
    layBase: () => {
      setThenable(base.thenable);
      navigation.showPage(base, { fromMemory: true });
    },
    onCommitted: () => {
      entries.renderedHref = target;
      writeRscShallowQuery(null);
      parked.clear();
    },
    onLateControl: () => navigation.askAgainOver(patch),
  });
  if (!laid) return false;
  screen.isFromCache = false;
  screen.showPatch(patch, { fromMemory: false });
  caches.rememberPatch(target, patch);
  RscMoveLine.laidOver(thenable);
  whenAkanSegmentOutletDraws(patch.outletKey, thenable, () => RscMoveLine.patchDrawn(thenable));
  navigation.scroll.shownAt();
  return true;
};

/** Draws the page on screen again from the server, at the address the tab shows. */
export const refreshOf =
  (navigation: RscNavigation, setThenable: SetThenable): NonNullable<typeof globalThis.__AKAN_RSC_REFRESH__> =>
  async ({ replayed, buildId, isForRest } = {}) => {
    const { caches, entries, requests, retry, screen } = navigation;
    const isRebuild = buildId !== undefined;
    //? Cutting the move would lose a press: a page refreshes unasked when its session renews or its screen differs.
    if (!isRebuild && requests.isLeaving(entries.renderedHref)) return await requests.oweRefresh();
    retry.asked({ replayed, isForRest });
    const navId = requests.supersedeForRefresh();
    const asker = globalThis.__AKAN_PAGE_ASKED__?.();
    const target = normalizeHref(csrLocation.shownHref);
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
    const { left } = screen;
    const under = replayed && left && !caches.hasFailed(left.base.thenable) ? left : null;
    const asked: RscPageAsked = {
      buildId,
      replaceOnRedirect: () => true,
      rereadUnder: under,
      navId,
      signal: requests.signalOf(navId, target),
      line: { silence },
      keepsPage: !isRebuild,
    };
    try {
      let next = await fetchRscPage(navigation, target, asked);
      if (next.type === "patched") {
        const { thenable } = next.patchedNode;
        if (thenable) await retry.whole(thenable);
        if (navId !== requests.navId) return;
        if (asker?.isFormers()) return await globalThis.__AKAN_RSC_REFRESH__?.({ replayed, buildId });
        if (under && laysReread(navigation, setThenable, { target, patch: next, base: under.base })) return;
        next = await fetchRscPage(navigation, target, { ...asked, rereadUnder: null });
      }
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
      if (navId === requests.navId && asker?.isFormers())
        return await globalThis.__AKAN_RSC_REFRESH__?.({ replayed, buildId });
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
      else navigation.showPage(next.node, { fromMemory: false });
      navigation.scroll.shownAt();
    } catch (error) {
      if (error instanceof RscRedirectNavigationStarted) return;
      if (navId === requests.navId) failed(error);
    } finally {
      silence?.end();
      requests.settle(navId);
    }
  };
