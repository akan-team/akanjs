import type { ReactNode } from "react";
import { createFromReadableStream } from "react-server-dom-webpack/client.browser";
import { csrLocation } from "../../client/csrLocation";
import { PendingNavigation } from "../../client/pendingNavigation";
import type { FlightLineRowHandler, FlightRowPass } from "../shared/flightRowReader";
import { decodeAkanRouterState } from "../shared/routeState";
import { rscErrorRowWatcher } from "../shared/rscHttp";
import { normalizeHref, RscClientCache } from "./rscClientCache";
import { RscDocumentLoad } from "./rscDocumentLoad";
import { RscEmptiedPage } from "./rscEmptiedPage";
import { RscHistory } from "./rscHistory";
import type { readInitialRsc } from "./rscInlineStream";
import { RscFetchFailed, RscRedirectNavigationStarted } from "./rscMoveErrors";
import { RscMoveLine } from "./rscMoveLine";
import { createRscNavigationCacheNode, deleteRscCacheEntryIfCurrent } from "./rscNavigationState";
import { RscParkedRedirect } from "./rscParkedRedirect";
import { RscRefreshRetry } from "./rscRefreshRetry";
import { RscRequests } from "./rscRequests";
import { type RscPageNode, type RscPatched, RscScreen } from "./rscScreen";
import { RscScrollRestoration } from "./rscScrollRestoration";
import { type RscThenable, trackRscThenable } from "./rscThenable";

declare global {
  var __AKAN_RSC_INITIAL_STATE__: string | undefined;
  var __AKAN_RSC_INITIAL_NOT_FOUND__: boolean | undefined;
}

/** What a move, a refresh and a redirect of one tab share: the page on screen, the kept ones, and the request on its way. */
export class RscNavigation {
  readonly scroll = new RscScrollRestoration();
  readonly entries = new RscHistory(this.scroll);
  readonly requests = new RscRequests();
  readonly caches: RscClientCache<RscThenable> = new RscClientCache({
    frame: () => this.screen.frame,
    base: () => this.screen.base,
    navId: () => this.requests.navId,
    pendingTarget: () => this.requests.pendingTarget,
  });
  readonly retry = new RscRefreshRetry((asked) => void globalThis.__AKAN_RSC_REFRESH__?.(asked));
  readonly parked = new RscParkedRedirect<RscPageNode>();
  /** The page the document came with. */
  readonly initialPage: RscPageNode;
  readonly screen: RscScreen;

  constructor({ rows, streamed }: ReturnType<typeof readInitialRsc>) {
    this.initialPage = createRscNavigationCacheNode({
      href: normalizeHref(window.location.href),
      thenable: this.thenableOf(rows),
      routerState: decodeAkanRouterState(globalThis.__AKAN_RSC_INITIAL_STATE__),
      streamed,
    });
    this.caches.pages.set(this.initialPage.href, this.initialPage);
    this.screen = new RscScreen(this.initialPage, globalThis.__AKAN_RSC_INITIAL_NOT_FOUND__ === true);
  }

  thenableOf(rows: FlightRowPass, ...onLineRows: FlightLineRowHandler[]): RscThenable {
    const watched = rows(
      ...onLineRows,
      rscErrorRowWatcher(() => this.caches.noteFailedRender(thenable)),
    );
    const thenable = trackRscThenable(createFromReadableStream<ReactNode>(watched) as RscThenable);
    return thenable;
  }

  showPage(node: RscPageNode, from: { fromMemory: boolean }): void {
    this.screen.showPage(node, from);
    if (!from.fromMemory) this.caches.forgetPatch(node.href);
    this.retry.settled();
    this.parked.clear();
    this.caches.forgetPatchesOfLostBases(node);
  }

  showNotFound(): void {
    this.screen.showNotFound();
    this.retry.settled();
    this.parked.clear();
  }

  /** For a redirect or a not-found row that came once the patch was laid. */
  askAgainOver({ tree }: RscPatched): void {
    //? Not a navigation, which the server answers with a patch again, laid before the same late row arrives.
    if (this.screen.frame?.tree !== tree || RscDocumentLoad.isUnderWay) return;
    if (this.requests.isPending) this.retry.asked({});
    else void globalThis.__AKAN_RSC_REFRESH__?.();
  }

  //? The layouts on screen were rendered for the other account too.
  forgetPagesOfAnotherAccount(): void {
    if (this.caches.forgetAnotherAccount()) this.screen.forgetLayouts();
  }

  forgetKeptPage(href: string): void {
    this.caches.forgetPatch(href);
    this.caches.pages.delete(href);
  }

  //? The navigation it cuts ends its pending entry only once it settles, which a slow stream holds back.
  keepPage(): void {
    this.requests.supersede();
    PendingNavigation.clear();
    csrLocation.onceBack(() => {
      if (this.requests.isPending || this.openAddress()) return;
      this.requests.settleOwedRefresh();
      if (!this.requests.isPending) this.retry.cutShort();
      this.resumeRedirect();
    });
  }

  openAddress(): boolean {
    if (this.requests.isPending || RscDocumentLoad.isUnderWay) return false;
    return this.entries.openAddress(() => this.retry.failed());
  }

  /** For a move whose page needs another document, which the person was asked about: the page on screen stays theirs. */
  keepAskedPage(): void {
    const isBack = !!PendingNavigation.entry()?.traversal && this.scroll.returnToShown();
    this.keepPage();
    if (!isBack) RscMoveLine.leaveLost();
  }

  /** Answers with the number of the move it makes, or `null` where it leaves the document. */
  followRedirect(target: string, replace: boolean): number | null {
    const navigate = globalThis.__AKAN_RSC_NAVIGATE__;
    if (!navigate) {
      RscDocumentLoad.start(target, replace, new RscRedirectNavigationStarted(target));
      return null;
    }
    if (RscEmptiedPage.endsCircle(target, replace)) return null;
    void navigate(target, { replace, scrollToTop: true }).catch((navError) => {
      if (RscFetchFailed.isUnanswered(navError)) this.retry.failed();
      else RscDocumentLoad.start(target, replace, navError);
    });
    return RscDocumentLoad.isUnderWay ? null : this.requests.navId;
  }

  resumeRedirect(): void {
    this.parked.resume(
      (node) => this.screen.isStillOnEntryOf(node),
      (location, replace) => this.followRedirect(location, replace),
    );
  }

  /** The document broke off: its page is read again for the rest, now or when somebody comes back to it. */
  askForRest(): void {
    if (!this.screen.isOf(this.initialPage)) this.caches.noteFailedRender(this.initialPage.thenable);
    else if (!this.retry.isOwed) void globalThis.__AKAN_RSC_REFRESH__?.({ isForRest: true });
  }

  /** The document came whole after all, so nobody waits for the page that was asked for in its place. */
  restCame(): void {
    if (!this.retry.isForRest || !this.screen.isOf(this.initialPage)) return;
    this.retry.settled();
    if (this.requests.isRefresh(this.requests.navId)) this.requests.supersede();
  }

  /** The document's own page redirects, once its first HTML was sent. */
  followInitialRedirect(method: "assign" | "replace", location: string): void {
    const node = this.initialPage;
    deleteRscCacheEntryIfCurrent(this.caches.pages, node.href, node);
    if (!this.screen.isOf(node)) return;
    if (this.requests.isPending)
      this.parked.park({ node, location: normalizeHref(location), replace: method === "replace" });
    else if (this.screen.isStillOnEntryOf(node)) window.location[method](location);
  }
}
