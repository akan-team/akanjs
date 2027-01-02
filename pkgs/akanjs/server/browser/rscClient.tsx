import { createElement, type ReactNode, type Usable, use, useLayoutEffect, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { DictionaryAsset } from "../../client/dictionaryAsset";
import { FrozenWork } from "../../client/frozenWork";
import { isUnsureReload, tellUnansweredScript } from "../../client/goneChunk";
import { pageErrorReporter } from "../../client/pageErrorReporter";
import { PendingNavigation } from "../../client/pendingNavigation";
import type {} from "../../client/rscNavigation";
import { chunkImportOf } from "./rscChunkImport";
import { normalizeHref, pageKeyOf } from "./rscClientCache";
import {
  type ChunkNavigation,
  ifLazyChunkGone,
  isBuildBundle,
  lazyLinkFailureKeyOf,
  reportingRootErrors,
} from "./rscClientChunks";
import { RscDocumentLine } from "./rscDocumentLine";
import { RscDocumentLoad } from "./rscDocumentLoad";
import { RscEarlyInput } from "./rscEarlyInput";
import { RscEmptiedPage } from "./rscEmptiedPage";
import { readInitialRsc } from "./rscInlineStream";
import { loadLaterDictionaries, refreshForLateDictionary } from "./rscLateDictionary";
import { RscMove } from "./rscMove";
import { watchMoveChunks } from "./rscMoveChunks";
import { RscMoveLine } from "./rscMoveLine";
import { RscNavigation } from "./rscNavigation";
import { refreshOf } from "./rscRefresh";
import type { ScrollRequest } from "./rscScrollRestoration";
import { resetAkanSegmentOutletPatches } from "./rscSegmentOutlet";
import type { RscThenable } from "./rscThenable";

declare global {
  var __AKAN_DICT_URL__: string | undefined;
  var __AKAN_IMPORT__: ((id: string) => Promise<unknown>) | undefined;
}

//? Under 'strict-dynamic' a chunk may be imported by a script another script added, as this module is, and not by
//? the document's inline bootstrap, whose loader therefore imports through this.
globalThis.__AKAN_IMPORT__ = chunkImportOf((id) => import(id));

RscDocumentLoad.watchRestore();

const documentLine = new RscDocumentLine(() => {
  if (isBuildBundle()) navigation.askForRest();
});
const initialRsc = readInitialRsc(() => documentLine.heard());
void initialRsc.streamed.then(() => {
  documentLine.end();
  navigation.restCame();
});
const navigation = new RscNavigation(initialRsc);
const { caches, entries, initialPage, requests, screen, scroll } = navigation;

globalThis.__AKAN_LATE_REDIRECT__ = (method, location) => navigation.followInitialRedirect(method, location);

const showsPageOf = ({ navId, href }: ChunkNavigation) =>
  requests.isRefresh(navId) || pageKeyOf(entries.renderedHref) === pageKeyOf(href);
watchMoveChunks({
  isCurrent: (navId) => navId === requests.navId,
  isAwaited: (asked) => requests.isPendingOf(asked.navId) && !showsPageOf(asked),
  isShown: showsPageOf,
  isLatest: (navId) => requests.isLastAsked(navId),
  isWaitedFor: ({ href }) => pageKeyOf(PendingNavigation.target() ?? "") === pageKeyOf(href),
  lose: (href) => {
    navigation.forgetKeptPage(href);
    RscMoveLine.lose(href);
  },
  keepPage: () => navigation.keepAskedPage(),
  giveUp: (href) => {
    navigation.forgetKeptPage(href);
    requests.supersede();
    RscMoveLine.giveUp();
  },
});

//? A rejected `import()` names neither the module that asked nor the one that failed to link, so a lazy chunk counts
//? as the page on screen's; only a page a navigation's response rendered can hold another build's modules, while a
//? chunk a deploy removed fails to fetch under the document's own page too.
function loadDocumentForLazyChunkFailure(error: unknown, goneKey?: string): void {
  if (requests.isLeaving(entries.renderedHref) || RscDocumentLoad.isUnderWay || !isBuildBundle()) return;
  const { navId } = requests;
  if (!goneKey)
    ifLazyChunkGone(error, (key) => navId === requests.navId && loadDocumentForLazyChunkFailure(error, key));
  const key = goneKey ?? (screen.isOf(initialPage) ? null : lazyLinkFailureKeyOf(error));
  if (key && navigator.onLine) RscDocumentLoad.start(null, true, error, key, !!goneKey && isUnsureReload(goneKey));
}

// Read by akanjs/client's isRscNavigationFromCache: data that must be current refetches instead of trusting a replay.
globalThis.__AKAN_RSC_IS_FROM_CACHE__ = () => screen.isFromCache;
globalThis.__AKAN_NOT_FOUND_VIEW__ = () => screen.isNotFound;
globalThis.__AKAN_RSC_PREFETCH__ = (href, priority) => caches.prefetch(href, priority);

function clearCache(): void {
  caches.clear();
  if (screen.isPatched) {
    void globalThis.__AKAN_RSC_REFRESH__?.();
    return;
  }
  const base = screen.frame?.base;
  if (!base || pageKeyOf(base.href) !== pageKeyOf(normalizeHref(window.location.href))) {
    screen.forgetLayouts();
    return;
  }
  resetAkanSegmentOutletPatches();
  caches.pages.set(base.href, base);
}

function Root(): ReactNode {
  const [thenable, setThenable] = useState<RscThenable>(initialPage.thenable);
  const [scrollRequest, setScrollRequest] = useState<ScrollRequest | null>(null);

  useLayoutEffect(() => RscMoveLine.pageDrawn(thenable), [thenable]);
  useLayoutEffect(() => documentLine.drawn(), []);

  useLayoutEffect(() => {
    if (scrollRequest?.hash) scroll.scrollToHash(scrollRequest.hash, scrollRequest.scrollY);
    else if (scrollRequest?.staysInPlace) scroll.stayAt(scrollRequest.scrollY, scrollRequest.streamed);
    else if (scrollRequest) scroll.scrollTo(scrollRequest.scrollY);
  }, [scrollRequest]);

  globalThis.__AKAN_RSC_CLEAR_CACHE__ = clearCache;
  globalThis.__AKAN_RSC_REFRESH__ = refreshOf(navigation, setThenable);
  globalThis.__AKAN_RSC_NAVIGATE__ = RscMove.navigateOf(navigation, { setThenable, setScrollRequest });
  return use(thenable as Usable<ReactNode>);
}

FrozenWork.watch();
entries.listen({ keepPage: () => navigation.keepPage(), unanswered: () => navigation.retry.failed() });

window.addEventListener("unhandledrejection", (event) => {
  loadDocumentForLazyChunkFailure(event.reason);
  if (isBuildBundle() && !RscDocumentLoad.isUnderWay)
    void tellUnansweredScript(event, () => globalThis.__AKAN_RSC_MOVE_UNANSWERED__?.());
});
const reportPageError = pageErrorReporter(() => screen.routeId);
const rootOptions = isBuildBundle()
  ? reportingRootErrors(loadDocumentForLazyChunkFailure, reportPageError, RscEmptiedPage.onEmptied)
  : undefined;
const hydrate = () => {
  for (const tag of document.head.querySelectorAll("script[data-akan-boot]")) tag.remove();
  globalThis.__AKAN_SHOW_PARTS__?.();
  RscEarlyInput.hydrating(() => hydrateRoot(document, createElement(Root), rootOptions));
  scroll.restoreDocumentLoad(initialRsc.streamed);
};
//? Hydrating without the dictionary still beats a dead page: client components show their keys until a navigation
//? loads it.
const initialDictionary = DictionaryAsset.load(globalThis.__AKAN_DICT_URL__).catch((error: unknown) =>
  console.error(`[rscClient] the page's dictionary failed to load: ${String(error)}`),
);
refreshForLateDictionary(() => requests.isPending);
void Promise.allSettled([initialPage.thenable, initialDictionary]).then(hydrate).then(loadLaterDictionaries);
