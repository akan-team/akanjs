import { createElement, type ReactNode, startTransition, type Usable, use, useLayoutEffect, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { createFromReadableStream } from "react-server-dom-webpack/client.browser";
import { AkanError } from "../../base/akanError";
import { csrLocation } from "../../client/csrLocation";
import { DictionaryAsset } from "../../client/dictionaryAsset";
import { PendingNavigation, type PendingNavigationEntry } from "../../client/pendingNavigation";
import type {} from "../../client/rscNavigation";
import { writeRscShallowQuery } from "../../client/rscShallowQuery";
import { AnsweredFailure } from "../../common/answeredFailure";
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
import { getRscPayloadStream, rscErrorRowWatcher, type RscRedirectRow, rscRedirectRowGuard } from "../shared/rscHttp";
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
import { commitRscPatch, type RscPatchedResult, validateRscPatchForGuardedCommit } from "./rscClientPatch";
import { RscEarlyInput } from "./rscEarlyInput";
import { getAkanHeadSnapshotPatchFailureReason } from "./rscHeadPatch";
import { readInitialRsc } from "./rscInlineStream";
import { refreshForLateDictionary } from "./rscLateDictionary";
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
import { RscScrollRestoration } from "./rscScrollRestoration";
import { resetAkanSegmentOutletPatches, whenAkanSegmentOutletDraws } from "./rscSegmentOutlet";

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

type RscThenable = Promise<ReactNode> & {
  status?: "pending" | "fulfilled" | "rejected";
  value?: ReactNode;
  reason?: unknown;
};
type RscCacheNode = RscNavigationCacheNode<RscThenable>;
type RscSegmentCacheNode = AkanSegmentCacheNode<RscThenable>;
type RscPatched = RscPatchedResult<RscThenable>;
type RscFetchResult =
  | { type: "rsc"; node: RscCacheNode; notFound?: boolean }
  | RscPatched
  | { type: "not-found" }
  | { type: "redirected"; status?: number };
interface ScrollRequest {
  scrollY: number;
  hash?: string;
}
let documentNavigationFallbackInFlight = false;

class RscRedirectNavigationStarted extends AkanError<"rscRedirectStarted"> {
  constructor(readonly location: string) {
    super("rscRedirectStarted", "[rscClient] RSC redirect navigation started", { statusCode: 303 });
    this.name = "RscRedirectNavigationStarted";
  }
}

// Thrown, never turned into a document navigation, which would trade a working page (and an in-page agent's session)
// for a 404. Matched by `name`, not instanceof: the RSC client is inlined into more than one browser bundle.
class RscRouteNotFound extends AkanError<"routeNotFound"> {
  constructor(readonly href: string) {
    super("routeNotFound", `[rscClient] no route at ${href}`, { statusCode: 404 });
    this.name = "RscRouteNotFound";
  }
}

// React's thenable status lets use() read a fulfilled payload synchronously; its suspend-and-ping path intermittently
// lost the re-commit when store updates raced the transition, leaving the previous page's DOM on screen.
function trackRscThenable(thenable: RscThenable): RscThenable {
  if (thenable.status !== undefined) return thenable;
  thenable.status = "pending";
  thenable.then(
    (value) => {
      thenable.status = "fulfilled";
      thenable.value = value;
    },
    (reason) => {
      thenable.status = "rejected";
      thenable.reason = reason;
    },
  );
  return thenable;
}

function createRscThenable(rows: FlightRowPass, ...onLineRows: FlightLineRowHandler[]): RscThenable {
  const watched = rows(
    ...onLineRows,
    rscErrorRowWatcher(() => caches.noteFailedRender(thenable)),
  );
  const thenable = trackRscThenable(createFromReadableStream<ReactNode>(watched) as RscThenable);
  return thenable;
}

//? A page restored from the back-forward cache outlived the document load its fallback started.
window.addEventListener("pageshow", (event) => {
  if (!event.persisted) return;
  documentNavigationFallbackInFlight = false;
  PendingNavigation.clear();
});

function hardNavigateAfterRscFailure(target: string, replace = false, error?: unknown): void {
  if (documentNavigationFallbackInFlight) return;
  documentNavigationFallbackInFlight = true;
  console.warn(`[rscClient] RSC navigation failed, falling back to document navigation: ${String(error)}`);
  //? `replace` or `assign` to the address the tab already shows with a `#fragment` only scrolls; it loads nothing.
  if (normalizeHref(target) === normalizeHref(window.location.href))
    (globalThis.__AKAN_DEV_RELOAD__ ?? (() => window.location.reload()))();
  else if (replace) window.location.replace(target);
  else window.location.assign(target);
}

function navigateAfterRscRedirect(target: string, replace = true): void {
  const error = new RscRedirectNavigationStarted(target);
  const navigate = globalThis.__AKAN_RSC_NAVIGATE__;
  if (!navigate) {
    hardNavigateAfterRscFailure(target, replace, error);
    return;
  }
  void navigate(target, { replace, scrollToTop: true }).catch((navError) => {
    hardNavigateAfterRscFailure(target, replace, navError);
  });
}

function commitRscPatchNavigation({
  target,
  patch,
  fromCache,
  replace,
  requestScroll,
}: {
  target: string;
  patch: RscPatched;
  fromCache: boolean;
  replace?: boolean;
  requestScroll?: () => void;
}): boolean {
  const committed = commitRscPatch(
    target,
    patch,
    () => {
      commitHistory(target, replace);
      shownNode = null;
      parkedRedirect.clear();
      requestScroll?.();
    },
    //? Not a navigation, which the server answers with a patch again, laid before the same late row arrives.
    () => {
      if (currentSegmentTree === patch.tree && !pendingRequest && !documentNavigationFallbackInFlight)
        void globalThis.__AKAN_RSC_REFRESH__?.();
    },
  );
  if (!committed) return false;
  currentCommitFromCache = fromCache;
  rememberPatchedRouteState(patch.tree, patch.patchedNode);
  return true;
}

function akanHistoryState(replace: boolean, shallow = false) {
  const shallowState = shallow ? { shallow: true, rendered: renderedHref } : {};
  const entryState = replace ? scrollRestoration.replaceEntry() : scrollRestoration.pushEntry();
  return { __akanRouter: { ...entryState, ...shallowState } };
}

// The href the page on screen was rendered for; a shallow entry changes the query without rendering anything.
let renderedHref = normalizeHref(window.location.href);
const scrollRestoration = new RscScrollRestoration();
const pathnameOf = (href: string) => new URL(href).pathname;

function commitHistory(target: string, replace: boolean | undefined) {
  if (replace) csrLocation.replace(akanHistoryState(true), target);
  else csrLocation.push(akanHistoryState(false), target);
  renderedHref = target;
  writeRscShallowQuery(null);
}

//? A shallow entry draws nothing, so its query reaches the page on screen only through this; back on the render, none.
function showShallowQuery(href: string): void {
  const query = withoutHash(href) === withoutHash(renderedHref) ? null : parseSearchParams(new URL(href).search);
  writeRscShallowQuery(query);
}

//? A move loading this very path has a query the page on screen was never rendered with. Written over it unasked, that
//? query would show in the address and nowhere in the page, so a shallow change made then loads its page instead.
function isLoadingThisPath(): boolean {
  const target = PendingNavigation.target();
  if (target === null || withoutHash(target) === withoutHash(renderedHref)) return false;
  return pathnameOf(target) === pathnameOf(renderedHref);
}

/** Writes the entry without asking the server for the page; only a change that keeps the rendered path qualifies. */
function navigateShallow(target: string, replace: boolean | undefined): boolean {
  if (pathnameOf(target) !== pathnameOf(renderedHref)) return false;
  if (replace) csrLocation.replace(akanHistoryState(true, true), target);
  else csrLocation.push(akanHistoryState(false, true), target);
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
    prefetched?: Response;
  } = {},
): Promise<RscFetchResult> {
  const shouldApplyNavigation = options.shouldApplyNavigation ?? (() => true);
  const navigation =
    options.navId === undefined
      ? undefined
      : { navId: options.navId, href, replace: options.replaceOnRedirect ?? (() => true) };
  const asked = caches.askedNow();
  const thenableOf = (rows: FlightRowPass) =>
    caches.noteAsked(createRscThenable(rows, ...(navigation ? [chunkRecorderOf(navigation)] : [])), asked);
  const responseResult = await fetchRscNavigationResponse(href, {
    buildId: options.buildId,
    currentRouterState,
    navigate: globalThis.__AKAN_RSC_NAVIGATE__,
    replaceOnRedirect: options.replaceOnRedirect,
    sendRouterState: options.sendRouterState,
    shouldApplyNavigation,
    signal: options.signal,
    prefetched: options.prefetched,
  });
  if (responseResult.type === "not-found" && shouldApplyNavigation())
    parkedRedirect.resume(stillOnItsEntry, navigateAfterRscRedirect);
  if (responseResult.type === "redirected" || responseResult.type === "not-found") return responseResult;
  //? Awaited before the result is returned, so no caller commits a page whose locale the Translator lacks.
  const dictionaryReady = DictionaryAsset.load(responseResult.response.headers.get(AKAN_RSC_DICTIONARY_HEADER));
  if (responseResult.type === "patch") {
    const [patchResult] = await Promise.all([
      validateRscPatchForGuardedCommit({
        currentTree: currentSegmentTree,
        response: responseResult.response,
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
  const res = responseResult.response;
  const stream = getRscPayloadStream(res);
  if (!stream)
    throw new AkanError("rscFetchFailed", `[rscClient] RSC fetch failed ${res.status} ${res.statusText}`, {
      statusCode: 502,
    });
  const nodeRef: { current?: RscCacheNode } = {};
  const handleRedirect = (redirect: RscRedirectRow) => {
    const node = nodeRef.current;
    if (node) deleteRscCacheEntryIfCurrent(caches.pages, href, node);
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
let currentRouterState: AkanRouterStateV1 | null = initialRouterState;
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
  documentNavigationFallbackInFlight = false;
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
const settleOwedRefresh = () => void owedRefresh.settle({ dropped: documentNavigationFallbackInFlight });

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
  if (documentNavigationFallbackInFlight || !isBuildBundle()) return;
  const showsItsPage = navigation.navId === refreshNavId || pageKeyOf(renderedHref) === pageKeyOf(navigation.href);
  const pending = pendingRequest?.navId === navigation.navId && !showsItsPage;
  const onScreen = navigation.navId === latestPageNavId && showsItsPage;
  if (!pending && !(onScreen && navigator.onLine && isLinkFailure(error))) return;
  if (!claimChunkReload(chunkId)) return;
  if (pending) hardNavigateAfterRscFailure(navigation.href, navigation.replace(), error);
  else hardNavigateAfterRscFailure(normalizeHref(window.location.href), true, error);
}

//? A rejected `import()` names neither the module that asked nor the one that failed to link, so a lazy chunk counts
//? as the page on screen's; only a page a navigation's response rendered can hold another build's modules, while a
//? chunk a deploy removed fails to fetch under the document's own page too.
function loadDocumentForLazyChunkFailure(error: unknown, goneKey?: string): void {
  if (isLeavingPage() || documentNavigationFallbackInFlight || !isBuildBundle()) return;
  const navId = navigationSeq;
  if (!goneKey) ifLazyChunkGone(error, (key) => navId === navigationSeq && loadDocumentForLazyChunkFailure(error, key));
  const key = goneKey ?? (shownNode === initialNode ? null : lazyLinkFailureKeyOf(error));
  if (key && navigator.onLine && claimChunkReload(key))
    hardNavigateAfterRscFailure(normalizeHref(window.location.href), true, error);
}

// Read by akanjs/client's isRscNavigationFromCache: data that must be current refetches instead of trusting a replay.
globalThis.__AKAN_RSC_IS_FROM_CACHE__ = () => currentCommitFromCache;
globalThis.__AKAN_NOT_FOUND_VIEW__ = () => shownNotFound;

function rememberCommittedRouteState(node: RscCacheNode): void {
  currentFullNode = node;
  shownNode = node;
  parkedRedirect.clear();
  caches.forgetPatchesOfLostBases(node);
  currentRouterState = node.routerState;
  currentSegmentTree = createAkanSegmentCacheTree(node);
  currentCommitKind = "full";
  shownNotFound = false;
}

//? A not-found view is never replayed or patched onto, so the page after it is rendered whole.
function forgetCommittedRouteState(): void {
  shownNode = null;
  parkedRedirect.clear();
  currentRouterState = null;
  currentSegmentTree = null;
  currentFullNode = null;
  currentCommitKind = "full";
  shownNotFound = true;
}

function rememberPatchedRouteState(tree: RscSegmentCacheNode, patchedNode: RscSegmentCacheNode): void {
  currentRouterState = patchedNode.routerState;
  currentSegmentTree = tree;
  currentCommitKind = "patch";
  shownNotFound = false;
}

function forgetPagesOfAnotherAccount(): void {
  if (!caches.forgetAnotherAccount()) return;
  //? The layouts on screen were rendered for the other account too, so the next page is not patched onto them.
  currentRouterState = null;
  currentSegmentTree = null;
}

globalThis.__AKAN_RSC_PREFETCH__ = (href, priority) => caches.prefetch(href, priority);

let drawnThenable: RscThenable = initialThenable;
let awaitedDraw: { pending: PendingNavigationEntry; thenable: RscThenable } | null = null;

//? React draws a transition later, and a replay of the page on screen sets the same thenable, which draws nothing.
function endPendingOnceDrawn(pending: PendingNavigationEntry, thenable: RscThenable): void {
  if (thenable === drawnThenable) PendingNavigation.end(pending);
  else awaitedDraw = { pending, thenable };
}

function Root(): ReactNode {
  const [thenable, setThenable] = useState<RscThenable>(initialThenable);
  const [scrollRequest, setScrollRequest] = useState<ScrollRequest | null>(null);

  useLayoutEffect(() => {
    drawnThenable = thenable;
    if (awaitedDraw?.thenable !== thenable) return;
    PendingNavigation.end(awaitedDraw.pending);
    awaitedDraw = null;
  }, [thenable]);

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
    if (!currentFullNode || pageKeyOf(currentFullNode.href) !== here) return;
    if (!rendersSameRoute(currentFullNode, currentRouterState)) return;
    resetAkanSegmentOutletPatches();
    caches.pages.set(currentFullNode.href, currentFullNode);
  };
}

function installRefresh(setThenable: (thenable: RscThenable) => void): void {
  globalThis.__AKAN_RSC_REFRESH__ = async ({ replayed, ...options } = {}) => {
    //? Cutting the move would lose a press: a page refreshes unasked when its session renews or its screen differs.
    if (options.buildId === undefined && isLeavingPage()) return await owedRefresh.owe();
    const navId = supersedeForRefresh();
    const target = normalizeHref(window.location.href);
    if (!replayed) caches.clear();
    const failed = (error: unknown) => {
      if (!replayed) hardNavigateAfterRscFailure(target, true, error);
      else console.warn(`[rscClient] ${target} stays as it was last rendered: ${String(error)}`);
    };
    try {
      const next = await fetchRsc(target, {
        ...options,
        replaceOnRedirect: () => true,
        sendRouterState: false,
        navId,
        shouldApplyNavigation: () => navId === navigationSeq,
        signal: requestSignalOf(navId, target),
      });
      if (next.type === "redirected") return;
      if (next.type === "not-found") {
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
        onLatestError: failed,
      });
      // Awaited before committing so use() never suspends the root transition (see trackRscThenable).
      await next.node.thenable;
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
          renderedHref = target;
          writeRscShallowQuery(null);
        },
        navId,
        getCurrentNavId: () => navigationSeq,
      });
      if (!committed) return;
      if (next.notFound) forgetCommittedRouteState();
      else rememberCommittedRouteState(next.node);
    } catch (error) {
      if (error instanceof RscRedirectNavigationStarted) return;
      if (navId === navigationSeq) failed(error);
    } finally {
      settleRequestOf(navId);
    }
  };
}

//? A shallow change made while its own path is loading lands as that move would have: a push writes no entry until its
//? page commits, so the change taking its place is what stacks one.
let loadingMove: { pending: PendingNavigationEntry; replace?: boolean; scrollToTop?: boolean } | null = null;

function installNavigate(
  setThenable: (thenable: RscThenable) => void,
  setScrollRequest: (request: ScrollRequest) => void,
): void {
  globalThis.__AKAN_RSC_NAVIGATE__ = async (href, asked = {}) => {
    const isOverLoad = !!asked.shallow && isLoadingThisPath();
    if (asked.shallow && !isOverLoad && navigateShallow(normalizeHref(href), asked.replace)) {
      supersedeKeepingPage();
      return;
    }
    const taken = isOverLoad && loadingMove?.pending === PendingNavigation.entry() ? loadingMove : null;
    const options = taken
      ? { scrollToTop: taken.scrollToTop, ...asked, replace: !!asked.replace && !!taken.replace }
      : asked;
    forgetPagesOfAnotherAccount();
    caches.prefetches.prune();
    const navId = supersedeForPageNavigation();
    const target = normalizeHref(href);
    const signal = requestSignalOf(navId, target);
    const pending = PendingNavigation.begin(target, { from: renderedHref, traversal: options.traversal });
    loadingMove = { pending, replace: options.replace, scrollToTop: options.scrollToTop };
    //? A committed page ends it once drawn, and a document load never does: the document is replaced still loading.
    let endsPending = true;
    //? A redirect replaces the entry this navigation is on, which a push does not write until its page commits.
    let ownsEntry = !!options.replace;
    let replay: RscThenable | undefined;
    const replaceOnRedirect = () => ownsEntry;
    const scrollY = options.scrollY ?? ((options.scrollToTop ?? true) ? 0 : undefined);
    const hash = options.scrollY === undefined ? new URL(target).hash : "";
    const requestScroll = scrollY === undefined ? undefined : () => setScrollRequest({ scrollY, hash });
    try {
      const replayed = caches.replayedPageOf(target);
      let nextNode = replayed;
      let notFound = false;
      let servedFromCache = !!nextNode;
      if (!nextNode) {
        const commitPatch = (patch: RscPatched, fromCache: boolean) => {
          const committed = commitRscPatchNavigation({
            target,
            patch,
            fromCache,
            replace: options.replace,
            requestScroll,
          });
          const { thenable } = patch.patchedNode;
          if (!committed || !thenable) return committed;
          endsPending = false;
          if (fromCache) replay = thenable;
          whenAkanSegmentOutletDraws(patch.outletKey, thenable, () => PendingNavigation.end(pending));
          return true;
        };
        if (caches.replayPatch(target, navId, (patch) => commitPatch(patch, true))) return;
        const warmed = caches.takePrefetch(target, signal);
        if (!warmed?.arrived) PendingNavigation.wait(pending);
        const prefetched = (await warmed?.response) ?? undefined;
        if (signal.aborted) return;
        if (!prefetched) PendingNavigation.wait(pending);
        servedFromCache = !!prefetched && !warmed?.fresh;
        const fetched = await fetchRsc(target, {
          replaceOnRedirect,
          navId,
          shouldApplyNavigation: () => navId === navigationSeq,
          signal,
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
        onLatestError: (error) => hardNavigateAfterRscFailure(target, options.replace, error),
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
          endPendingOnceDrawn(pending, node.thenable);
        },
        updateHistory: () => {
          commitHistory(target, options.replace);
          ownsEntry = true;
        },
        requestScroll,
        navId,
        getCurrentNavId: () => navigationSeq,
      });
      if (!committed) return;
      replay = replayed?.thenable;
      if (notFound) forgetCommittedRouteState();
      else rememberCommittedRouteState(nextNode);
    } catch (error) {
      if (error instanceof RscRedirectNavigationStarted) return;
      // Rethrown before the fallback: a document navigation would land on the very 404 this refusal exists to avoid.
      if (error instanceof RscRouteNotFound) throw error;
      if (navId !== navigationSeq) return;
      endsPending = false;
      hardNavigateAfterRscFailure(target, options.replace, error);
    } finally {
      settleRequestOf(navId);
      if (endsPending) PendingNavigation.end(pending);
      if (replay && navId === navigationSeq && caches.isOutdated(replay))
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
      .__AKAN_RSC_NAVIGATE__?.(window.location.href, { replace: true, scrollToTop: false, scrollY, traversal: true })
      ?.catch((error: unknown) => hardNavigateAfterRscFailure(window.location.href, true, error));
  else {
    //? Still a navigation: one in flight would otherwise commit its page onto the entry this move landed on.
    supersedeKeepingPage();
    showShallowQuery(here);
    if (scrollY !== undefined) scrollRestoration.scrollTo(scrollY);
  }
  window.setTimeout(() => {
    if (globalThis.__AKAN_DEV_SYNC_NAVIGATION_APPLYING__) return;
    const href = globalThis.__AKAN_GET_SYNC_ROUTE_HREF__?.(window.location.href) ?? window.location.href;
    globalThis.__AKAN_DEV_SYNC_NAVIGATION__?.(href, "pop");
  }, 0);
});

AnsweredFailure.listen();
window.addEventListener("unhandledrejection", (event) => loadDocumentForLazyChunkFailure(event.reason));
const reportPageError = pageErrorReporter(() => currentRouterState?.routeId ?? null);
const rootOptions = isBuildBundle() ? reportingRootErrors(loadDocumentForLazyChunkFailure, reportPageError) : undefined;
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
void Promise.allSettled([initialThenable, initialDictionary]).then(hydrate);
