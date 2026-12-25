import { createElement, type ReactNode, startTransition, type Usable, use, useLayoutEffect, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { createFromReadableStream } from "react-server-dom-webpack/client.browser";
import { AkanError } from "../../base/akanError";
import { csrLocation } from "../../client/csrLocation";
import { DictionaryAsset } from "../../client/dictionaryAsset";
import { PendingNavigation, type PendingNavigationEntry } from "../../client/pendingNavigation";
import type {} from "../../client/rscNavigation";
import { writeRscShallowQuery } from "../../client/rscShallowQuery";
import { parseSearchParams } from "../../common/parseSearchParams";
import {
  type FlightLineRowHandler,
  type FlightRowPass,
  flightRowPassOf,
  flightRowsEndWatcher,
} from "../shared/flightRowReader";
import {
  AKAN_RSC_DICTIONARY_HEADER,
  type AkanRouterStateV1,
  decodeAkanRouterState,
  readAkanRouterStateResponseHeader,
} from "../shared/routeState";
import {
  getRscPayloadStream,
  isFlightResponse,
  rscErrorRowWatcher,
  type RscRedirectRow,
  rscRedirectRowGuard,
} from "../shared/rscHttp";
import { rscBodyOf, RscSilence } from "./rscBody";
import { normalizeHref, pageKeyOf, RscClientCache, withoutHash } from "./rscClientCache";
import {
  type ChunkNavigation,
  chunkRecorderOf,
  claimChunkReload,
  ifLazyChunkGone,
  isBuildBundle,
  isLinkFailure,
  lazyLinkFailureKeyOf,
  navigationOfChunk,
  noteChunkLoadFailure,
  reportingRootErrors,
} from "./rscClientChunks";
import { pageErrorReporter } from "./rscClientErrors";
import { fetchRscNavigationResponse } from "./rscClientFetch";
import {
  commitRscPatch,
  commitRscPatchWithBase,
  type RscPatchedResult,
  validateRscPatchForGuardedCommit,
} from "./rscClientPatch";
import { RscDocumentLoad } from "./rscDocumentLoad";
import { RscEarlyInput } from "./rscEarlyInput";
import { RscEmptiedPage } from "./rscEmptiedPage";
import { getAkanHeadSnapshotPatchFailureReason } from "./rscHeadPatch";
import { readInitialRsc } from "./rscInlineStream";
import { loadLaterDictionaries, refreshForLateDictionary } from "./rscLateDictionary";
import { beginMove, entryWritten, forgetMove, isOverLoadingMove, pathnameOf, takeOverMove } from "./rscLoadingMove";
import { RscFetchFailed, RscRedirectNavigationStarted, RscRouteNotFound } from "./rscMoveErrors";
import { RscMoveLine } from "./rscMoveLine";
import {
  type AkanSegmentCacheNode,
  commitLatestRscNavigation,
  createAkanSegmentCacheTree,
  createRscNavigationCacheNode,
  deleteRscCacheEntryIfCurrent,
  mountsNewRouteLevels,
  NEW_ROUTE_LEVEL_WAIT_MS,
  observeRscNavigationNode,
  rendersSameRoute,
  type RscNavigationCacheNode,
  settledOrAfter,
} from "./rscNavigationState";
import { RscOwedRefresh } from "./rscOwedRefresh";
import { RscParkedRedirect } from "./rscParkedRedirect";
import { RscRefreshRetry } from "./rscRefreshRetry";
import { RscScrollRestoration, type ScrollRequest } from "./rscScrollRestoration";
import { resetAkanSegmentOutletPatches, whenAkanSegmentOutletDraws } from "./rscSegmentOutlet";
import { type RscThenable, trackRscThenable } from "./rscThenable";

declare global {
  var __AKAN_RSC_INITIAL_STATE__: string | undefined;
  var __AKAN_RSC_INITIAL_NOT_FOUND__: boolean | undefined;
  var __AKAN_DICT_URL__: string | undefined;
  var __AKAN_IMPORT__: ((id: string) => Promise<unknown>) | undefined;
  var __webpack_chunk_load__: ((chunkId: string) => Promise<unknown>) | undefined;
}

//? Under 'strict-dynamic' a chunk may be imported by a script another script added, as this module is, and not by
//? the document's inline bootstrap, whose loader therefore imports through this.
globalThis.__AKAN_IMPORT__ = (id) => import(id);

type RscCacheNode = RscNavigationCacheNode<RscThenable>;
type RscSegmentCacheNode = AkanSegmentCacheNode<RscThenable>;
type RscPatched = RscPatchedResult<RscThenable>;
type RscFetchResult =
  | { type: "rsc"; node: RscCacheNode; notFound?: boolean }
  | RscPatched
  | { type: "not-found" }
  | { type: "redirected"; status?: number };

function createRscThenable(rows: FlightRowPass, ...onLineRows: FlightLineRowHandler[]): RscThenable {
  const watched = rows(
    ...onLineRows,
    rscErrorRowWatcher(() => caches.noteFailedRender(thenable)),
  );
  const thenable = trackRscThenable(createFromReadableStream<ReactNode>(watched) as RscThenable);
  return thenable;
}

RscDocumentLoad.watchRestore();

function navigateAfterRscRedirect(target: string, replace = true): void {
  const navigate = globalThis.__AKAN_RSC_NAVIGATE__;
  if (!navigate) {
    RscDocumentLoad.start(target, replace, new RscRedirectNavigationStarted(target));
    return;
  }
  if (RscEmptiedPage.endsCircle(target, replace)) return;
  void navigate(target, { replace, scrollToTop: true }).catch((navError) => {
    if (RscFetchFailed.isUnanswered(navError)) refreshRetry.failed();
    else RscDocumentLoad.start(target, replace, navError);
  });
}

function commitRscPatchNavigation({
  target,
  rendered = target,
  patch,
  fromCache,
  layBase,
  replace,
  requestScroll,
}: {
  target: string;
  rendered?: string;
  patch: RscPatched;
  fromCache: boolean;
  /** Lays the page the patch goes under, when that one is not on screen. */
  layBase?: () => void;
  replace?: boolean;
  requestScroll?: () => void;
}): boolean {
  const onCommitted = () => {
    commitHistory(target, replace, rendered);
    shownNode = null;
    parkedRedirect.clear();
    requestScroll?.();
  };
  //? Not a navigation, which the server answers with a patch again, laid before the same late row arrives.
  const onLateControl = () => {
    if (currentSegmentTree === patch.tree && !pendingRequest && !RscDocumentLoad.isUnderWay)
      void globalThis.__AKAN_RSC_REFRESH__?.();
  };
  const committed = layBase
    ? commitRscPatchWithBase(rendered, patch, layBase, onCommitted, onLateControl)
    : commitRscPatch(rendered, patch, onCommitted, onLateControl);
  if (!committed) return false;
  currentCommitFromCache = fromCache;
  rememberPatchedRouteState(patch.tree, patch.patchedNode);
  return true;
}

function akanHistoryState(replace: boolean, shallowOver?: string) {
  const shallowState = shallowOver ? { shallow: true, rendered: shallowOver } : {};
  const entryState = replace ? scrollRestoration.replaceEntry() : scrollRestoration.pushEntry();
  return { __akanRouter: { ...entryState, ...shallowState } };
}

// The href the page on screen was rendered for; a shallow entry changes the query without rendering anything.
let renderedHref = normalizeHref(window.location.href);
const scrollRestoration = new RscScrollRestoration();

function commitHistory(target: string, replace: boolean | undefined, rendered = target) {
  const state = akanHistoryState(!!replace, rendered === target ? undefined : rendered);
  if (replace) csrLocation.replace(state, target);
  else csrLocation.push(state, target);
  entryWritten();
  renderedHref = rendered;
  showShallowQuery(target);
}

//? A shallow entry draws nothing, so its query reaches the page on screen only through this; back on the render, none.
function showShallowQuery(href: string): void {
  const query = withoutHash(href) === withoutHash(renderedHref) ? null : parseSearchParams(new URL(href).search);
  writeRscShallowQuery(query);
}

/** Writes the entry without asking the server for the page; only a change that keeps the rendered path qualifies. */
function navigateShallow(target: string, replace: boolean | undefined): boolean {
  if (pathnameOf(target) !== pathnameOf(renderedHref)) return false;
  if (replace) csrLocation.replace(akanHistoryState(true, renderedHref), target);
  else csrLocation.push(akanHistoryState(false, renderedHref), target);
  scrollRestoration.shownAt();
  showShallowQuery(target);
  return true;
}

async function fetchRsc(
  href: string,
  options: {
    buildId?: number;
    replaceOnRedirect?: () => boolean;
    shouldApplyNavigation?: () => boolean;
    sendRouterState?: boolean;
    navId?: number;
    signal?: AbortSignal;
    line?: Pick<RscMoveLine, "silence"> & Partial<Pick<RscMoveLine, "isHeld">>;
    prefetched?: Response;
    keepsPage?: boolean;
  } = {},
): Promise<RscFetchResult> {
  const shouldApplyNavigation = options.shouldApplyNavigation ?? (() => true);
  const navigation =
    options.navId === undefined
      ? undefined
      : { navId: options.navId, href, replace: options.replaceOnRedirect ?? (() => true) };
  //? A refresh asks for the address, which a query changed in place may have moved off the page kept under it.
  const onRefused = () => {
    if (caches.forgetIfLetIn(href, ...(options.keepsPage ? [renderedHref] : []))) forgetLayouts();
  };
  const asked = caches.askedNow();
  let whole = Promise.resolve();
  const thenableOf = (rows: FlightRowPass) => {
    const thenable = createRscThenable(rows, ...(navigation ? [chunkRecorderOf(navigation)] : []));
    refreshRetry.noteBody(thenable, whole);
    whole.catch(() => caches.noteFailedRender(thenable));
    return caches.noteAsked(thenable, asked);
  };
  const responseResult = await fetchRscNavigationResponse(href, {
    buildId: options.buildId,
    currentRouterState,
    navigate: globalThis.__AKAN_RSC_NAVIGATE__,
    replaceOnRedirect: options.replaceOnRedirect,
    sendRouterState: options.sendRouterState,
    shouldApplyNavigation,
    onRefused,
    signal: options.signal,
    silence: options.line?.silence,
    prefetched: options.prefetched,
  });
  if (responseResult.type === "not-found" && shouldApplyNavigation()) {
    forgetMove();
    parkedRedirect.resume(stillOnItsEntry, navigateAfterRscRedirect);
  }
  if (responseResult.type === "redirected" || responseResult.type === "not-found") return responseResult;
  //? Awaited before the result is returned, so no caller commits a page whose locale the Translator lacks.
  const dictionaryReady = DictionaryAsset.load(responseResult.response.headers.get(AKAN_RSC_DICTIONARY_HEADER)).catch(
    (error: unknown) => {
      throw options.keepsPage ? new RscFetchFailed(null, { cause: error }) : error;
    },
  );
  void dictionaryReady.then(loadLaterDictionaries, () => undefined);
  const res = responseResult.response;
  if (getRscPayloadStream(res) && !isFlightResponse(res)) throw new RscFetchFailed(res.status, { isForeign: true });
  const body = res.body ? rscBodyOf(res.body, { signal: options.signal, ...options.line }) : null;
  if (body) ({ whole } = body);
  const response = body ? new Response(body.stream, res) : res;
  if (responseResult.type === "patch") {
    const [patchResult] = await Promise.all([
      validateRscPatchForGuardedCommit({
        currentTree: currentSegmentTree,
        response,
        patch: responseResult.patch,
        href,
        createThenable: thenableOf,
        navId: options.navId,
        getCurrentNavId: () => navigationSeq,
        getHeadSnapshotPatchFailureReason: getAkanHeadSnapshotPatchFailureReason,
      }),
      dictionaryReady,
    ]);
    if (patchResult.status === "patched") {
      if (!patchResult.headSnapshot)
        throw new AkanError("invalidRscResponse", "[rscClient] validated RSC patch is missing a head snapshot");
      return {
        type: "patched",
        tree: patchResult.tree,
        patchedNode: patchResult.patchedNode,
        patch: responseResult.patch,
        outletKey: patchResult.outletKey,
        headSnapshot: patchResult.headSnapshot,
      };
    }
    return fetchRsc(href, {
      ...options,
      prefetched: undefined,
      sendRouterState: false,
    });
  }
  const stream = getRscPayloadStream(response);
  if (!stream) throw new RscFetchFailed(res.status);
  const nodeRef: { current?: RscCacheNode } = {};
  const handleRedirect = (redirect: RscRedirectRow) => {
    const node = nodeRef.current;
    if (node) deleteRscCacheEntryIfCurrent(caches.pages, href, node);
    onRefused();
    const applies = shouldApplyNavigation();
    //? A later navigation may have replayed this page, under another fragment or back from elsewhere, and still show it.
    if (!applies && node !== shownNode) return;
    const location = redirect.location ? normalizeHref(redirect.location) : href;
    const replace = redirect.method !== "push" && (options.replaceOnRedirect?.() ?? true);
    if (!applies && node && pendingRequest) parkedRedirect.park({ node, location, replace });
    else navigateAfterRscRedirect(location, replace);
  };
  let endStream = () => {};
  const streamed = new Promise<void>((resolve) => {
    endStream = resolve;
  });
  const thenable = thenableOf(
    flightRowPassOf(stream, rscRedirectRowGuard({ onRedirect: handleRedirect }), flightRowsEndWatcher(endStream)),
  );
  const node = createRscNavigationCacheNode({
    href,
    thenable,
    routerState: responseResult.notFound ? null : readAkanRouterStateResponseHeader(res.headers),
    streamed,
  });
  nodeRef.current = node;
  await dictionaryReady;
  return {
    type: "rsc",
    node,
    notFound: responseResult.notFound,
  };
}

const caches = new RscClientCache<RscThenable>({
  routerState: () => currentRouterState,
  tree: () => currentSegmentTree,
  base: () => currentFullNode,
  navId: () => navigationSeq,
  pendingTarget: () => pendingRequest?.target,
});
const refreshRetry = new RscRefreshRetry((asked) => void globalThis.__AKAN_RSC_REFRESH__?.(asked));
const initialRsc = readInitialRsc();
const initialThenable = createRscThenable(initialRsc.rows);
const initialRouterState = decodeAkanRouterState(globalThis.__AKAN_RSC_INITIAL_STATE__);
const initialNode = createRscNavigationCacheNode({
  href: normalizeHref(window.location.href),
  thenable: initialThenable,
  routerState: initialRouterState,
  streamed: initialRsc.streamed,
});
caches.pages.set(initialNode.href, initialNode);
//? What the next request names as the layouts on screen: `null` asks for the next page whole.
let currentRouterState: AkanRouterStateV1 | null = initialRouterState;
let shownRouteId = initialRouterState?.routeId ?? null;
let currentSegmentTree: RscSegmentCacheNode | null = createAkanSegmentCacheTree(initialNode);
let currentFullNode: RscCacheNode | null = initialNode;
let shownNode: RscCacheNode | null = initialNode;
const parkedRedirect = new RscParkedRedirect<RscCacheNode>();
let currentCommitKind: "full" | "patch" = "full";
let currentCommitFromCache = false;
let shownNotFound = globalThis.__AKAN_RSC_INITIAL_NOT_FOUND__ === true;
let navigationSeq = 0;
let pendingRequest: { navId: number; controller: AbortController; target: string } | null = null;
let latestPageNavId = 0;

//? Back or Forward moves the URL before its page loads, and a redirect then would replace the entry it moved to; a
//? shallow entry, its query or fragment changed in place, still shows the page it was written over.
const stillOnItsEntry = (node: RscCacheNode) => {
  const entry = (window.history.state as { __akanRouter?: { shallow?: boolean; rendered?: string } } | null)
    ?.__akanRouter;
  const here = normalizeHref(window.location.href);
  return node === shownNode && pageKeyOf(node.href) === withoutHash(entry?.shallow ? entry.rendered : here);
};

globalThis.__AKAN_LATE_REDIRECT__ = (method, location) => {
  deleteRscCacheEntryIfCurrent(caches.pages, initialNode.href, initialNode);
  if (initialNode !== shownNode) return;
  if (pendingRequest)
    parkedRedirect.park({ node: initialNode, location: normalizeHref(location), replace: method === "replace" });
  else if (stillOnItsEntry(initialNode)) window.location[method](location);
};

//? Only a request whose page has not committed is cut: a committed one may still stream the Suspense content on screen.
function supersedeNavigation(): number {
  pendingRequest?.controller.abort();
  pendingRequest = null;
  return ++navigationSeq;
}

//? A page navigation started after a fallback supersedes its document load, or follows a `beforeunload` that kept the
//? page; a refresh does not, since a timer can start one while that document is still loading.
function supersedeForPageNavigation(): number {
  RscDocumentLoad.isUnderWay = false;
  return supersedeNavigation();
}

let refreshNavId: number | undefined;
function supersedeForRefresh(): number {
  refreshNavId = supersedeNavigation();
  return refreshNavId;
}

//? The navigation it cuts ends its pending entry only once it settles, which a slow stream holds back.
function supersedeKeepingPage(): void {
  supersedeNavigation();
  settleOwedRefresh();
  PendingNavigation.clear();
  if (!pendingRequest) refreshRetry.cutShort();
  parkedRedirect.resume(stillOnItsEntry, navigateAfterRscRedirect);
}

function requestSignalOf(navId: number, target: string): AbortSignal {
  latestPageNavId = navId;
  const controller = new AbortController();
  pendingRequest = { navId, controller, target: pageKeyOf(target) };
  return controller.signal;
}

function settleRequestOf(navId: number): void {
  if (pendingRequest?.navId !== navId) return;
  pendingRequest = null;
  settleOwedRefresh();
}

const isLeavingPage = () =>
  !!pendingRequest && pendingRequest.navId !== refreshNavId && pendingRequest.target !== pageKeyOf(renderedHref);

const owedRefresh = new RscOwedRefresh(() => globalThis.__AKAN_RSC_REFRESH__?.());
const settleOwedRefresh = () => void owedRefresh.settle({ dropped: RscDocumentLoad.isUnderWay });

//? A replica a rolling deploy has not reached can send a page whose chunks import a name this document's narrowed
//? vendors lack, and RSDW keeps the failed load; one reload per chunk keeps a chunk that always fails from looping.
const loadChunk = globalThis.__webpack_chunk_load__;
if (loadChunk)
  globalThis.__webpack_chunk_load__ = (chunkId) => {
    const loading = loadChunk(chunkId);
    const navigation = navigationOfChunk(chunkId);
    loading.catch(noteChunkLoadFailure);
    if (navigation) loading.catch((error: unknown) => loadDocumentForChunkFailure(chunkId, navigation, error));
    return loading;
  };

function loadDocumentForChunkFailure(chunkId: string, navigation: ChunkNavigation, error: unknown): void {
  if (RscDocumentLoad.isUnderWay || !isBuildBundle()) return;
  const showsItsPage = navigation.navId === refreshNavId || pageKeyOf(renderedHref) === pageKeyOf(navigation.href);
  const pending = pendingRequest?.navId === navigation.navId && !showsItsPage;
  const onScreen = navigation.navId === latestPageNavId && showsItsPage;
  if (!pending && !(onScreen && navigator.onLine && isLinkFailure(error))) return;
  if (!claimChunkReload(chunkId)) return;
  if (pending) RscDocumentLoad.start(navigation.href, navigation.replace(), error);
  else RscDocumentLoad.start(normalizeHref(window.location.href), true, error);
}

//? A rejected `import()` names neither the module that asked nor the one that failed to link, so a lazy chunk counts
//? as the page on screen's; only a page a navigation's response rendered can hold another build's modules, while a
//? chunk a deploy removed fails to fetch under the document's own page too.
function loadDocumentForLazyChunkFailure(error: unknown, goneKey?: string): void {
  if (isLeavingPage() || RscDocumentLoad.isUnderWay || !isBuildBundle()) return;
  const navId = navigationSeq;
  if (!goneKey) ifLazyChunkGone(error, (key) => navId === navigationSeq && loadDocumentForLazyChunkFailure(error, key));
  const key = goneKey ?? (shownNode === initialNode ? null : lazyLinkFailureKeyOf(error));
  if (key && navigator.onLine && claimChunkReload(key))
    RscDocumentLoad.start(normalizeHref(window.location.href), true, error);
}

// Read by akanjs/client's isRscNavigationFromCache: data that must be current refetches instead of trusting a replay.
globalThis.__AKAN_RSC_IS_FROM_CACHE__ = () => currentCommitFromCache;
globalThis.__AKAN_NOT_FOUND_VIEW__ = () => shownNotFound;

function rememberCommittedRouteState(node: RscCacheNode): void {
  currentFullNode = node;
  shownNode = node;
  refreshRetry.settled();
  parkedRedirect.clear();
  caches.forgetPatchesOfLostBases(node);
  currentRouterState = node.routerState;
  shownRouteId = node.routerState?.routeId ?? null;
  currentSegmentTree = createAkanSegmentCacheTree(node);
  currentCommitKind = "full";
  shownNotFound = false;
}

//? A not-found view is never replayed or patched onto, so the page after it is rendered whole.
function forgetCommittedRouteState(): void {
  shownNode = null;
  refreshRetry.settled();
  parkedRedirect.clear();
  currentRouterState = null;
  shownRouteId = null;
  currentSegmentTree = null;
  currentFullNode = null;
  currentCommitKind = "full";
  shownNotFound = true;
}

function rememberPatchedRouteState(tree: RscSegmentCacheNode, patchedNode: RscSegmentCacheNode): void {
  currentRouterState = patchedNode.routerState;
  shownRouteId = patchedNode.routerState.routeId;
  currentSegmentTree = tree;
  currentCommitKind = "patch";
  shownNotFound = false;
}

function forgetLayouts(): void {
  currentRouterState = null;
  currentSegmentTree = null;
}

//? The layouts on screen were rendered for the other account too.
function forgetPagesOfAnotherAccount(): void {
  if (caches.forgetAnotherAccount()) forgetLayouts();
}

globalThis.__AKAN_RSC_PREFETCH__ = (href, priority) => caches.prefetch(href, priority);

function Root(): ReactNode {
  const [thenable, setThenable] = useState<RscThenable>(initialThenable);
  const [scrollRequest, setScrollRequest] = useState<ScrollRequest | null>(null);

  useLayoutEffect(() => RscMoveLine.pageDrawn(thenable), [thenable]);

  useLayoutEffect(() => {
    if (scrollRequest?.hash) scrollRestoration.scrollToHash(scrollRequest.hash, scrollRequest.scrollY);
    else if (scrollRequest) scrollRestoration.scrollTo(scrollRequest.scrollY);
  }, [scrollRequest]);

  installCacheClear();
  installRefresh(setThenable);
  installNavigate(setThenable, setScrollRequest);
  return use(thenable as Usable<ReactNode>);
}

function installCacheClear(): void {
  globalThis.__AKAN_RSC_CLEAR_CACHE__ = () => {
    caches.clear();
    if (currentCommitKind === "patch") {
      void globalThis.__AKAN_RSC_REFRESH__?.();
      return;
    }
    const here = pageKeyOf(normalizeHref(window.location.href));
    const isOfHere = !!currentFullNode && pageKeyOf(currentFullNode.href) === here;
    if (!currentFullNode || !isOfHere || !rendersSameRoute(currentFullNode, currentRouterState)) {
      forgetLayouts();
      return;
    }
    resetAkanSegmentOutletPatches();
    caches.pages.set(currentFullNode.href, currentFullNode);
  };
}

function installRefresh(setThenable: (thenable: RscThenable) => void): void {
  globalThis.__AKAN_RSC_REFRESH__ = async ({ replayed, ...options } = {}) => {
    //? Cutting the move would lose a press: a page refreshes unasked when its session renews or its screen differs.
    if (options.buildId === undefined && isLeavingPage()) return await owedRefresh.owe();
    refreshRetry.asked({ replayed });
    const navId = supersedeForRefresh();
    const target = normalizeHref(window.location.href);
    forgetPagesOfAnotherAccount();
    if (!replayed) {
      caches.clear();
      forgetLayouts();
    }
    const isRebuild = options.buildId !== undefined;
    const silence = isRebuild ? undefined : new RscSilence();
    const failed = (error: unknown) => {
      if (!replayed && (isRebuild || !RscFetchFailed.leavesPage(error))) {
        RscDocumentLoad.start(target, true, error);
        return;
      }
      console.warn(`[rscClient] ${target} stays as it was last rendered: ${String(error)}`);
      refreshRetry.failed();
    };
    try {
      const next = await fetchRsc(target, {
        ...options,
        replaceOnRedirect: () => true,
        sendRouterState: false,
        navId,
        shouldApplyNavigation: () => navId === navigationSeq,
        signal: requestSignalOf(navId, target),
        line: { silence },
        keepsPage: !isRebuild,
      });
      if (next.type === "redirected") return;
      if (next.type === "not-found") {
        refreshRetry.settled();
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
        getCurrentNavId: () => navigationSeq,
        isExpectedNavigationError: (error) => error instanceof RscRedirectNavigationStarted,
        onLatestError: () => undefined,
      });
      // Awaited before committing so use() never suspends the root transition (see trackRscThenable).
      await next.node.thenable;
      //? Laid whole or not at all: a line that breaks after the first rows would put notices where the page was fine.
      if (!isRebuild) await refreshRetry.whole(next.node.thenable);
      const committed = commitLatestRscNavigation({
        cache: next.notFound ? undefined : caches.pages,
        href: target,
        thenable: next.node,
        maxEntries: RscClientCache.maxEntries,
        startTransition,
        commitThenable: (node) => {
          currentCommitFromCache = false;
          resetAkanSegmentOutletPatches();
          setThenable(node.thenable);
          RscMoveLine.laidOver(node.thenable);
          renderedHref = target;
          writeRscShallowQuery(null);
        },
        navId,
        getCurrentNavId: () => navigationSeq,
      });
      if (!committed) return;
      if (next.notFound) forgetCommittedRouteState();
      else rememberCommittedRouteState(next.node);
      scrollRestoration.shownAt();
    } catch (error) {
      if (error instanceof RscRedirectNavigationStarted) return;
      if (navId === navigationSeq) failed(error);
    } finally {
      silence?.end();
      settleRequestOf(navId);
    }
  };
}

const moveLineOf = (pending: PendingNavigationEntry, navId: number) =>
  new RscMoveLine(pending, {
    scroll: scrollRestoration,
    retry: refreshRetry,
    isCurrent: () => navId === navigationSeq,
  });

function installNavigate(
  setThenable: (thenable: RscThenable) => void,
  setScrollRequest: (request: ScrollRequest) => void,
): void {
  globalThis.__AKAN_RSC_NAVIGATE__ = async (href, asked = {}) => {
    const target = normalizeHref(href);
    if (asked.shallow && !isOverLoadingMove(asked, renderedHref) && navigateShallow(target, asked.replace)) {
      supersedeKeepingPage();
      return;
    }
    const options = takeOverMove(asked, target, renderedHref);
    forgetPagesOfAnotherAccount();
    caches.prefetches.prune();
    const navId = supersedeForPageNavigation();
    const signal = requestSignalOf(navId, target);
    const pending = beginMove(target, renderedHref, options, supersedeKeepingPage);
    const line = moveLineOf(pending, navId);
    //? A committed page ends it once drawn, and a document load never does: the document is replaced still loading.
    let endsPending = true;
    //? A redirect replaces the entry this navigation is on, which a push does not write until its page commits.
    let replay: RscThenable | undefined;
    let isBaseOutdated = false;
    const replaceOnRedirect = () => !pending.drop;
    const scrollY = options.scrollY ?? ((options.scrollToTop ?? true) ? 0 : undefined);
    const hash = options.scrollY === undefined ? new URL(target).hash : "";
    const requestScroll = scrollY === undefined ? undefined : () => setScrollRequest({ scrollY, hash });
    try {
      const kept = caches.keptHrefOf(target, options.rendered);
      const replayed = caches.replayedPageOf(kept);
      let nextNode = replayed;
      let notFound = false;
      let servedFromCache = !!nextNode;
      if (!nextNode) {
        const commitPatch = (patch: RscPatched, fromCache: boolean, layBase?: () => void) => {
          const committed = commitRscPatchNavigation({
            target,
            rendered: fromCache ? kept : target,
            patch,
            fromCache,
            layBase,
            replace: options.replace,
            requestScroll,
          });
          const { thenable } = patch.patchedNode;
          if (!committed || !thenable) return committed;
          endsPending = false;
          if (fromCache) replay = thenable;
          line.laid(thenable);
          whenAkanSegmentOutletDraws(patch.outletKey, thenable, () => line.drawn());
          return true;
        };
        const below = options.traversal ? caches.patchWithBaseOf(kept) : undefined;
        if (below) {
          const layBase = () => {
            setThenable(below.base.thenable);
            rememberCommittedRouteState(below.base);
          };
          if (commitPatch(below.patch, true, layBase)) {
            isBaseOutdated = caches.isOutdated(below.base.thenable);
            return;
          }
        }
        if (caches.replayPatch(kept, navId, (patch) => commitPatch(patch, true))) return;
        const taken = caches.takePrefetch(target, signal);
        if (!taken?.arrived) PendingNavigation.wait(pending);
        const prefetched = (await taken?.response) ?? undefined;
        if (signal.aborted) return;
        if (!prefetched) PendingNavigation.wait(pending);
        servedFromCache = !!prefetched && !taken?.fresh;
        const fetched = await fetchRsc(target, {
          replaceOnRedirect,
          navId,
          shouldApplyNavigation: () => navId === navigationSeq,
          signal,
          line,
          prefetched,
        });
        if (fetched.type === "redirected") return;
        if (fetched.type === "not-found") throw new RscRouteNotFound(target);
        if (fetched.type === "patched") {
          if (navId !== navigationSeq) return;
          if (commitPatch(fetched, servedFromCache)) {
            caches.rememberPatch(target, fetched);
            return;
          }
          caches.forgetPatch(target);
          PendingNavigation.wait(pending);
          const fallback = await fetchRsc(target, {
            replaceOnRedirect,
            sendRouterState: false,
            navId,
            shouldApplyNavigation: () => navId === navigationSeq,
            signal,
            line,
          });
          if (fallback.type === "redirected") return;
          if (fallback.type === "not-found") throw new RscRouteNotFound(target);
          if (fallback.type === "patched") throw new AkanError("invalidRscResponse", "[rscClient] fallback is a patch");
          nextNode = fallback.node;
          notFound = !!fallback.notFound;
        } else {
          nextNode = fetched.node;
          notFound = !!fetched.notFound;
        }
      }
      observeRscNavigationNode({
        cache: caches.pages,
        node: nextNode,
        navId,
        getCurrentNavId: () => navigationSeq,
        isExpectedNavigationError: (error) => error instanceof RscRedirectNavigationStarted,
        onLatestError: (error) =>
          RscFetchFailed.isUnanswered(error) || RscDocumentLoad.start(target, options.replace, error),
      });
      // Awaited before committing so use() never suspends the root transition (see trackRscThenable).
      await nextNode.thenable;
      if (!notFound && mountsNewRouteLevels(currentRouterState, nextNode.routerState))
        await settledOrAfter(nextNode.streamed, NEW_ROUTE_LEVEL_WAIT_MS);
      //? A replay stays keyed by its own href alone, where a redirect or a failure deletes it, never by the fragment it serves.
      const committed = commitLatestRscNavigation({
        cache: notFound || replayed ? undefined : caches.pages,
        href: target,
        thenable: nextNode,
        maxEntries: RscClientCache.maxEntries,
        startTransition,
        commitThenable: (node) => {
          currentCommitFromCache = servedFromCache;
          resetAkanSegmentOutletPatches();
          setThenable(node.thenable);
          endsPending = false;
          line.drawnWith(node.thenable);
        },
        updateHistory: () => commitHistory(target, options.replace, replayed ? kept : target),
        requestScroll,
        navId,
        getCurrentNavId: () => navigationSeq,
      });
      if (!committed) return;
      replay = replayed?.thenable;
      if (notFound) forgetCommittedRouteState();
      else rememberCommittedRouteState(nextNode);
      line.laid(nextNode.thenable);
    } catch (error) {
      if (error instanceof RscRedirectNavigationStarted) return;
      // Rethrown before the fallback: a document navigation would land on the very 404 this refusal exists to avoid.
      if (error instanceof RscRouteNotFound) throw error;
      if (navId !== navigationSeq) return;
      if (RscFetchFailed.isUnanswered(error)) {
        refreshRetry.moveFailed();
        throw error;
      }
      endsPending = false;
      RscDocumentLoad.start(target, options.replace, error);
    } finally {
      settleRequestOf(navId);
      if (endsPending) PendingNavigation.end(pending);
      if (replay && navId === navigationSeq && (isBaseOutdated || caches.isOutdated(replay)))
        void globalThis.__AKAN_RSC_REFRESH__?.({ replayed: true });
    }
  };
}

window.addEventListener("popstate", (event) => {
  const here = normalizeHref(window.location.href);
  const entry = (event.state as { __akanRouter?: { shallow?: boolean; rendered?: string } } | null)?.__akanRouter;
  const scrollY = scrollRestoration.traverseTo(event.state);
  //? A shallow entry shows the render that was on screen when it was written, which a later same-path push replaces.
  const keepsPage = withoutHash(entry?.shallow ? entry.rendered : here) === withoutHash(renderedHref);
  // The URL already moved, so a refused route falls back to the document route's real not-found page.
  if (!keepsPage)
    void globalThis
      .__AKAN_RSC_NAVIGATE__?.(window.location.href, {
        replace: true,
        scrollToTop: false,
        scrollY,
        traversal: true,
        rendered: entry?.shallow ? entry.rendered : undefined,
      })
      ?.catch((error: unknown) => {
        if (!RscFetchFailed.isUnanswered(error)) RscDocumentLoad.start(window.location.href, true, error);
        else if (scrollRestoration.returnToShown()) globalThis.__AKAN_RSC_MOVE_UNANSWERED__?.();
        else refreshRetry.failed();
      });
  else {
    //? Still a navigation: one in flight would otherwise commit its page onto the entry this move landed on.
    supersedeKeepingPage();
    scrollRestoration.shownAt();
    showShallowQuery(here);
    if (scrollY !== undefined) scrollRestoration.scrollTo(scrollY);
  }
  window.setTimeout(() => {
    if (globalThis.__AKAN_DEV_SYNC_NAVIGATION_APPLYING__) return;
    const href = globalThis.__AKAN_GET_SYNC_ROUTE_HREF__?.(window.location.href) ?? window.location.href;
    globalThis.__AKAN_DEV_SYNC_NAVIGATION__?.(href, "pop");
  }, 0);
});

window.addEventListener("unhandledrejection", (event) => loadDocumentForLazyChunkFailure(event.reason));
const reportPageError = pageErrorReporter(() => shownRouteId);
const rootOptions = isBuildBundle()
  ? reportingRootErrors(loadDocumentForLazyChunkFailure, reportPageError, RscEmptiedPage.onEmptied)
  : undefined;
const hydrate = () => {
  for (const tag of document.head.querySelectorAll("script[data-akan-boot]")) tag.remove();
  RscEarlyInput.hydrating(() => hydrateRoot(document, createElement(Root), rootOptions));
  scrollRestoration.restoreDocumentLoad(initialRsc.streamed);
};
//? Hydrating without the dictionary still beats a dead page: client components show their keys until a navigation
//? loads it.
const initialDictionary = DictionaryAsset.load(globalThis.__AKAN_DICT_URL__).catch((error: unknown) =>
  console.error(`[rscClient] the page's dictionary failed to load: ${String(error)}`),
);
refreshForLateDictionary(() => !!pendingRequest);
void Promise.allSettled([initialThenable, initialDictionary]).then(hydrate).then(loadLaterDictionaries);
