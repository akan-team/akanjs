import { AkanError } from "../../base/akanError";
import * as LateTexts from "../../client/lateTexts";
import { type FlightRowPass, flightRowPassOf, flightRowsEndWatcher } from "../shared/flightRowReader";
import { AKAN_RSC_DICTIONARY_HEADER, readAkanRouterStateResponseHeader } from "../shared/routeState";
import { getRscPayloadStream, isFlightResponse, type RscRedirectRow, rscRedirectRowGuard } from "../shared/rscHttp";
import { rscBodyOf } from "./rscBody";
import { normalizeHref } from "./rscClientCache";
import { chunkRecorderOf } from "./rscClientChunks";
import { fetchRscNavigationResponse } from "./rscClientFetch";
import { validateRscPatchForGuardedCommit } from "./rscClientPatch";
import { getAkanHeadSnapshotPatchFailureReason } from "./rscHeadPatch";
import { loadLaterDictionaries } from "./rscLateDictionary";
import { forgetMove } from "./rscLoadingMove";
import { RscFetchFailed } from "./rscMoveErrors";
import type { RscMoveLine } from "./rscMoveLine";
import type { RscNavigation } from "./rscNavigation";
import { createRscNavigationCacheNode, deleteRscCacheEntryIfCurrent } from "./rscNavigationState";
import type { RscPageNode, RscPatched } from "./rscScreen";

export type RscFetchResult =
  | { type: "rsc"; node: RscPageNode; notFound?: boolean }
  | RscPatched
  | { type: "not-found" }
  | { type: "redirected"; status?: number };

export interface RscPageAsked {
  navId: number;
  signal: AbortSignal;
  line: Pick<RscMoveLine, "silence"> & Partial<Pick<RscMoveLine, "isHeld">>;
  replaceOnRedirect: () => boolean;
  buildId?: number;
  sendRouterState?: boolean;
  prefetched?: Response;
  /** For a refresh, whose page stays on screen if this one does not come. */
  keepsPage?: boolean;
}

/** Asks the server for the page of `href`, whole or as a patch of the layouts on screen, and follows its redirects. */
export const fetchRscPage = async (
  navigation: RscNavigation,
  href: string,
  asked: RscPageAsked,
): Promise<RscFetchResult> => {
  const { caches, requests, retry, screen } = navigation;
  const isCurrent = () => asked.navId === requests.navId;
  const chunkNavigation = { navId: asked.navId, href, replace: asked.replaceOnRedirect };
  //? A refresh asks for the address, which a query changed in place may have moved off the page kept under it.
  const onRefused = () => {
    if (caches.forgetIfLetIn(href, ...(asked.keepsPage ? [navigation.entries.renderedHref] : [])))
      screen.forgetLayouts();
  };
  const askedAt = caches.askedNow();
  let whole = Promise.resolve();
  const thenableOf = (rows: FlightRowPass) => {
    const thenable = navigation.thenableOf(rows, chunkRecorderOf(chunkNavigation));
    retry.noteBody(thenable, whole);
    whole.catch(() => caches.noteFailedRender(thenable));
    return caches.noteAsked(thenable, askedAt);
  };
  const answer = await fetchRscNavigationResponse(href, {
    buildId: asked.buildId,
    currentRouterState: screen.routerState,
    navigate: globalThis.__AKAN_RSC_NAVIGATE__,
    replaceOnRedirect: asked.replaceOnRedirect,
    sendRouterState: asked.sendRouterState,
    shouldApplyNavigation: isCurrent,
    onRefused,
    signal: asked.signal,
    silence: asked.line.silence,
    prefetched: asked.prefetched,
  });
  if (answer.type === "not-found" && isCurrent()) {
    forgetMove();
    navigation.resumeRedirect();
  }
  if (answer.type === "redirected" || answer.type === "not-found") return answer;
  //? Awaited before the result is returned, so no caller commits a page whose locale the Translator lacks.
  const res = answer.response;
  const texts = res.headers.get(AKAN_RSC_DICTIONARY_HEADER);
  const dictionaryReady = LateTexts.loadPage(texts, isCurrent).catch((error: unknown) => {
    throw asked.keepsPage ? new RscFetchFailed(null, { cause: error }) : error;
  });
  void dictionaryReady.then(loadLaterDictionaries, () => undefined);
  if (getRscPayloadStream(res) && !isFlightResponse(res)) throw new RscFetchFailed(res.status, { isForeign: true });
  const body = res.body ? rscBodyOf(res.body, { signal: asked.signal, ...asked.line }) : null;
  if (body) ({ whole } = body);
  const response = body ? new Response(body.stream, res) : res;
  if (answer.type === "patch") {
    const [patchResult] = await Promise.all([
      validateRscPatchForGuardedCommit({
        currentTree: screen.tree,
        response,
        patch: answer.patch,
        href,
        createThenable: thenableOf,
        navId: asked.navId,
        getCurrentNavId: () => requests.navId,
        getHeadSnapshotPatchFailureReason: getAkanHeadSnapshotPatchFailureReason,
      }),
      dictionaryReady,
    ]);
    if (patchResult.status !== "patched")
      return fetchRscPage(navigation, href, { ...asked, prefetched: undefined, sendRouterState: false });
    const { tree, patchedNode, outletKey, headSnapshot } = patchResult;
    if (!headSnapshot)
      throw new AkanError("invalidRscResponse", "[rscClient] validated RSC patch is missing a head snapshot");
    return { type: "patched", tree, patchedNode, patch: answer.patch, outletKey, headSnapshot };
  }
  const stream = getRscPayloadStream(response);
  if (!stream) throw new RscFetchFailed(res.status);
  const nodeRef: { current?: RscPageNode } = {};
  const handleRedirect = (redirect: RscRedirectRow) => {
    const node = nodeRef.current;
    if (node) deleteRscCacheEntryIfCurrent(caches.pages, href, node);
    onRefused();
    const applies = isCurrent();
    //? A later navigation may have replayed this page, under another fragment or back from elsewhere, and still show it.
    if (!applies && !screen.isOf(node)) return;
    const location = redirect.location ? normalizeHref(redirect.location) : href;
    const replace = redirect.method !== "push" && asked.replaceOnRedirect();
    if (!applies && node && requests.isPending) navigation.parked.park({ node, location, replace });
    else navigation.followRedirect(location, replace);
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
    routerState: answer.notFound ? null : readAkanRouterStateResponseHeader(res.headers),
    streamed,
  });
  nodeRef.current = node;
  await dictionaryReady;
  return { type: "rsc", node, notFound: answer.notFound };
};
