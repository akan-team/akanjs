import { startTransition } from "react";
import { AkanError } from "../../base/akanError";
import { PendingNavigation, type PendingNavigationEntry } from "../../client/pendingNavigation";
import { normalizeHref, RscClientCache } from "./rscClientCache";
import { commitRscPatch } from "./rscClientPatch";
import { RscDocumentLoad } from "./rscDocumentLoad";
import { beginMove, isOverLoadingMove, keepsMoveOnItsWay, takeOverMove } from "./rscLoadingMove";
import { RscFetchFailed, RscRedirectNavigationStarted, RscRouteNotFound } from "./rscMoveErrors";
import { RscMoveLine } from "./rscMoveLine";
import type { RscNavigation } from "./rscNavigation";
import {
  commitLatestRscNavigation,
  mountsNewRouteLevels,
  NEW_ROUTE_LEVEL_WAIT_MS,
  observeRscNavigationNode,
  settledOrAfter,
} from "./rscNavigationState";
import { fetchRscPage, type RscFetchResult, type RscPageAsked } from "./rscPageRequest";
import type { RscPageNode, RscPatched } from "./rscScreen";
import type { ScrollRequest } from "./rscScrollRestoration";
import { resetAkanSegmentOutletPatches, whenAkanSegmentOutletDraws } from "./rscSegmentOutlet";
import type { RscThenable } from "./rscThenable";

type Navigate = NonNullable<typeof globalThis.__AKAN_RSC_NAVIGATE__>;
type MoveOptions = NonNullable<Parameters<Navigate>[1]>;

interface MoveRoot {
  setThenable: (thenable: RscThenable) => void;
  setScrollRequest: (request: ScrollRequest) => void;
}

interface MovePage {
  node: RscPageNode;
  notFound?: boolean;
  fromCache: boolean;
  /** Kept from an earlier visit, under an address of its own. */
  isReplay?: boolean;
}

/** One change of the page: from memory where it is kept, else from the server, laid on the page on screen. */
export class RscMove {
  readonly #navigation: RscNavigation;
  readonly #root: MoveRoot;
  readonly #target: string;
  readonly #options: MoveOptions;
  readonly #navId: number;
  readonly #signal: AbortSignal;
  readonly #pending: PendingNavigationEntry;
  readonly #line: RscMoveLine;
  readonly #requestScroll: ((streamed?: PromiseLike<void>) => void) | undefined;
  readonly #asker = globalThis.__AKAN_PAGE_ASKED__?.();
  /** The address whose kept page serves this move: the target's, or the one a query was changed in place over. */
  #kept: string;
  //? A committed page ends it once drawn, and a document load never does: the document is replaced still loading.
  #endsPending = true;
  #replay: RscThenable | undefined;
  #isBaseOutdated = false;
  #askedAnew: Promise<void> | void = undefined;

  static navigateOf(navigation: RscNavigation, root: MoveRoot): Navigate {
    return async (href, asked = {}) => {
      const { entries, requests } = navigation;
      const target = normalizeHref(href);
      if (RscDocumentLoad.leavesFor(target, asked.replace)) return void requests.supersede();
      if (
        asked.shallow &&
        !isOverLoadingMove(asked, entries.renderedHref) &&
        entries.writeShallow(target, asked.replace)
      ) {
        const isLeaving = requests.isLeaving(entries.renderedHref);
        if (!keepsMoveOnItsWay(asked, isLeaving)) navigation.keepPage();
        return;
      }
      const move = new RscMove(navigation, root, target, takeOverMove(asked, target, entries.renderedHref));
      await move.#run();
      await move.#askedAnew;
    };
  }

  private constructor(navigation: RscNavigation, root: MoveRoot, target: string, options: MoveOptions) {
    const { caches, entries, requests, retry, scroll } = navigation;
    this.#navigation = navigation;
    this.#root = root;
    this.#target = target;
    this.#options = options;
    this.#kept = target;
    navigation.forgetPagesOfAnotherAccount();
    caches.prefetches.prune();
    this.#navId = requests.supersedeForMove();
    this.#signal = requests.signalOf(this.#navId, target);
    if (!options.traversal && PendingNavigation.entry()?.traversal) entries.traversalCut();
    const shownHref = RscMoveLine.shownHref(entries.renderedHref);
    this.#pending = beginMove(target, shownHref, options, () => navigation.keepPage());
    this.#line = new RscMoveLine(this.#pending, { scroll, retry, isCurrent: () => this.#isCurrent() });
    const leftAt = options.scrollY ?? (options.staysInPlace ? entries.offsetAhead : undefined);
    const scrollY = leftAt ?? ((options.scrollToTop ?? true) ? 0 : undefined);
    const hash = leftAt === undefined ? new URL(target).hash : "";
    if (options.staysInPlace && leftAt === undefined)
      this.#requestScroll = (streamed) =>
        root.setScrollRequest({ scrollY: window.scrollY, staysInPlace: true, streamed });
    else if (scrollY !== undefined) this.#requestScroll = () => root.setScrollRequest({ scrollY, hash });
  }

  #isCurrent() {
    return this.#navId === this.#navigation.requests.navId;
  }

  async #run() {
    const { caches } = this.#navigation;
    try {
      this.#kept = caches.keptHrefOf(this.#target, this.#options.rendered);
      const replayed = caches.replayedPageOf(this.#kept, this.#options);
      if (!replayed && this.#laysKeptPatch()) return;
      const kept = replayed && (await this.#readied({ node: replayed, fromCache: true, isReplay: true }));
      if (!this.#isCurrent()) return;
      //? A redirect that came meanwhile has let go of the kept page, with nobody on it to be sent on.
      const page = kept && caches.keeps(kept.node) ? kept : await this.#askedPage();
      if (!page) return;
      if (page !== kept) await this.#readied(page);
      //? Nothing awaited from here to `#end`: a move started in between would cut the stream of the page just laid.
      if (!this.#isForFormer()) this.#lay(page);
    } catch (error) {
      this.#fail(error);
    } finally {
      this.#end();
    }
  }

  /** Whether it was asked for somebody who has gone since: the same move then starts for whoever is there. */
  #isForFormer(): boolean {
    if (!this.#isCurrent() || !this.#asker?.isFormers()) return false;
    this.#askedAnew = globalThis.__AKAN_RSC_NAVIGATE__?.(this.#target, this.#options);
    return true;
  }

  async #readied(page: MovePage): Promise<MovePage> {
    const { node, notFound } = page;
    this.#watchRender(node);
    // Awaited before committing so use() never suspends the root transition (see trackRscThenable).
    await node.thenable;
    if (!notFound && mountsNewRouteLevels(this.#navigation.screen.frame?.routerState ?? null, node.routerState))
      await settledOrAfter(node.streamed, NEW_ROUTE_LEVEL_WAIT_MS);
    return page;
  }

  #laysKeptPatch(): boolean {
    const { caches } = this.#navigation;
    const below = this.#options.traversal ? caches.patchWithBaseOf(this.#kept) : undefined;
    if (below) {
      const layBase = () => {
        this.#root.setThenable(below.base.thenable);
        this.#navigation.showPage(below.base, { fromMemory: true });
      };
      if (this.#laysPatch(below.patch, true, layBase)) {
        this.#isBaseOutdated = caches.isOutdated(below.base.thenable);
        return true;
      }
    }
    return caches.replayPatch(this.#kept, this.#navId, (patch) => this.#laysPatch(patch, true));
  }

  /**
   * False where the page on screen is no longer the one the patch is for. `layBase` lays the page the patch goes under,
   * when that one is not on screen.
   */
  #laysPatch(patch: RscPatched, fromCache: boolean, layBase?: () => void): boolean {
    const { entries, parked, screen } = this.#navigation;
    const rendered = fromCache ? this.#kept : this.#target;
    const onCommitted = () => {
      entries.commit(this.#target, this.#options.replace, rendered);
      parked.clear();
      this.#requestScroll?.();
    };
    const onLateControl = () => this.#navigation.askAgainOver(patch);
    if (!commitRscPatch(rendered, patch, { layBase, onCommitted, onLateControl })) return false;
    screen.isFromCache = fromCache;
    screen.showPatch(patch, { fromMemory: fromCache });
    const { thenable } = patch.patchedNode;
    if (!thenable) return true;
    this.#endsPending = false;
    if (fromCache) this.#replay = thenable;
    this.#line.laid(thenable);
    whenAkanSegmentOutletDraws(patch.outletKey, thenable, () => this.#line.drawn());
    return true;
  }

  /** The page the server answers with; null once the move went elsewhere, was overtaken, or shows its page by a patch. */
  async #askedPage(): Promise<MovePage | null> {
    const taken = this.#navigation.caches.takePrefetch(this.#target, this.#signal);
    if (!taken?.arrived) PendingNavigation.wait(this.#pending);
    const prefetched = (await taken?.response) ?? undefined;
    if (this.#signal.aborted) return null;
    if (!prefetched) PendingNavigation.wait(this.#pending);
    const fromCache = !!prefetched && !taken?.fresh;
    const asked: RscPageAsked = {
      //? A redirect replaces the entry this navigation is on, which a push does not write until its page commits.
      replaceOnRedirect: () => !this.#pending.drop,
      navId: this.#navId,
      signal: this.#signal,
      line: this.#line,
    };
    const answer = await fetchRscPage(this.#navigation, this.#target, { ...asked, prefetched });
    const fetched = this.#isForFormer() ? null : this.#found(answer);
    if (!fetched) return null;
    if (fetched.type === "rsc") return { ...fetched, fromCache };
    if (!this.#isCurrent()) return null;
    if (this.#laysPatch(fetched, fromCache)) {
      this.#navigation.caches.rememberPatch(this.#target, fetched);
      return null;
    }
    this.#navigation.caches.forgetPatch(this.#target);
    PendingNavigation.wait(this.#pending);
    const whole = this.#found(await fetchRscPage(this.#navigation, this.#target, { ...asked, rereadUnder: null }));
    if (whole?.type === "patched") throw new AkanError("invalidRscResponse", "[rscClient] fallback is a patch");
    return whole && { ...whole, fromCache };
  }

  #found(fetched: RscFetchResult) {
    if (fetched.type === "not-found") throw new RscRouteNotFound(this.#target);
    return fetched.type === "redirected" ? null : fetched;
  }

  #watchRender(node: RscPageNode) {
    const { caches, requests } = this.#navigation;
    observeRscNavigationNode({
      cache: caches.pages,
      node,
      navId: this.#navId,
      getCurrentNavId: () => requests.navId,
      isExpectedNavigationError: (error) => error instanceof RscRedirectNavigationStarted,
      onLatestError: (error) =>
        RscFetchFailed.isUnanswered(error) || RscDocumentLoad.start(this.#target, this.#options.replace, error),
    });
  }

  #lay({ node, notFound, fromCache, isReplay }: MovePage) {
    const { caches, entries, requests, screen } = this.#navigation;
    //? A replay stays keyed by its own href alone, where a redirect or a failure deletes it, never by the fragment it serves.
    const committed = commitLatestRscNavigation({
      cache: notFound || isReplay ? undefined : caches.pages,
      href: this.#target,
      thenable: node,
      maxEntries: RscClientCache.maxEntries,
      startTransition,
      commitThenable: ({ thenable }) => {
        screen.isFromCache = fromCache;
        resetAkanSegmentOutletPatches();
        this.#root.setThenable(thenable);
        this.#endsPending = false;
        this.#line.drawnWith(thenable);
      },
      updateHistory: () => entries.commit(this.#target, this.#options.replace, isReplay ? this.#kept : this.#target),
      requestScroll: () => this.#requestScroll?.(node.streamed),
      navId: this.#navId,
      getCurrentNavId: () => requests.navId,
    });
    if (!committed) return;
    if (isReplay) this.#replay = node.thenable;
    if (notFound) this.#navigation.showNotFound();
    else this.#navigation.showPage(node, { fromMemory: !!isReplay });
    this.#line.laid(node.thenable);
  }

  #fail(error: unknown) {
    if (error instanceof RscRedirectNavigationStarted) return;
    // Rethrown before the fallback: a document navigation would land on the very 404 this refusal exists to avoid.
    if (error instanceof RscRouteNotFound) throw error;
    if (!this.#isCurrent()) return;
    if (RscFetchFailed.isUnanswered(error)) {
      this.#navigation.retry.moveFailed();
      throw error;
    }
    this.#endsPending = false;
    this.#navigation.parked.ended(this.#navId);
    if (RscDocumentLoad.start(this.#target, this.#options.replace, error)) this.#navigation.keepAskedPage();
  }

  #end() {
    this.#navigation.requests.settle(this.#navId);
    if (this.#endsPending) {
      RscMoveLine.endedWithoutPage(this.#pending);
      if (!this.#options.traversal && this.#isCurrent()) this.#navigation.openAddress();
    }
    if (!this.#replay || !this.#isCurrent()) return;
    if (this.#isBaseOutdated || this.#navigation.caches.isOutdated(this.#replay))
      void globalThis.__AKAN_RSC_REFRESH__?.({ replayed: true });
  }
}
