import { AkanError } from "../../base/akanError";
import type { PageAsker } from "../../client/cookie";
import { RedirectCircle } from "../../client/redirectCircle";
import { isUnansweredStatus } from "../../client/unansweredStatus";
import {
  AKAN_RSC_CURRENT_ROUTE_HEADER,
  AKAN_RSC_IMPORT_MAP_HEADER,
  AKAN_RSC_NOT_FOUND_HEADER,
  AKAN_RSC_PREFETCH_HEADER,
  type AkanRouterStateV1,
  type AkanRscPatchMetadata,
  appendAkanRouterStateRequestHeaders,
  readAkanRscPatchMetadataResponseHeaders,
} from "../shared/routeState";
import type { RscSilence } from "./rscBody";
import { redirectCircleAt, RscFetchFailed } from "./rscMoveErrors";

export type RscClientFetchResponseResult =
  | { type: "response"; response: Response; notFound?: boolean }
  | { type: "patch"; response: Response; patch: AkanRscPatchMetadata }
  | { type: "not-found" }
  | { type: "redirected"; status?: number };

interface PageRequest {
  signal?: AbortSignal;
  silence?: RscSilence;
}

const rscEndpointOf = (href: string, buildId?: number) => {
  const endpoint = new URL("/__rsc", window.location.origin);
  endpoint.searchParams.set("url", href);
  if (buildId !== undefined) endpoint.searchParams.set("buildId", String(buildId));
  return endpoint;
};

const rscRequestHeaders = () => {
  const headers = new Headers({ Accept: "text/x-component", "Cache-Control": "no-cache" });
  const importMapKey = (globalThis as { __AKAN_IMPORT_MAP_KEY__?: string }).__AKAN_IMPORT_MAP_KEY__;
  if (importMapKey) headers.set(AKAN_RSC_IMPORT_MAP_HEADER, importMapKey);
  return headers;
};

//? Cut only after the headers: a rotated single-use refresh token in their Set-Cookie must still reach the browser.
const fetchKeepingHeaders = async (
  endpoint: URL,
  init: RequestInit,
  signal: AbortSignal | undefined,
  asker?: PageAsker,
) => {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const response = await fetch(endpoint, { ...init, signal: controller.signal });
  globalThis.__AKAN_PAGE_ANSWERED__?.(signal?.aborted ? undefined : asker);
  const cut = () => controller.abort(signal?.reason);
  if (signal?.aborted) {
    cut();
    signal.throwIfAborted();
  }
  signal?.addEventListener("abort", cut, { once: true });
  return response;
};

//? The request itself is left to end, for the same Set-Cookie: only the wait for it does.
const answeredOrLost = async (fetching: Promise<Response>, { signal, silence }: PageRequest) => {
  try {
    const response = await (silence ? Promise.race([fetching, silence.lost]) : fetching);
    silence?.heard();
    return response;
  } catch (error) {
    silence?.end();
    throw signal?.aborted || error instanceof RscFetchFailed ? error : new RscFetchFailed(null, { cause: error });
  }
};

//? The click may leave from another page than this one, so RscPrefetchCache hands a patch over only under its own base.
export const fetchRscPrefetchResponse = (
  href: string,
  signal: AbortSignal,
  currentRouterState: AkanRouterStateV1 | null = null,
) => {
  const headers = rscRequestHeaders();
  headers.set(AKAN_RSC_PREFETCH_HEADER, "1");
  appendAkanRouterStateRequestHeaders(headers, currentRouterState);
  return fetchKeepingHeaders(rscEndpointOf(href), { headers, credentials: "same-origin", cache: "no-store" }, signal);
};

export async function fetchRscNavigationResponse(
  href: string,
  options: {
    buildId?: number;
    currentRouterState: AkanRouterStateV1 | null | undefined;
    navigate?: (href: string, options?: { replace?: boolean; scrollToTop?: boolean }) => Promise<void> | void;
    replaceOnRedirect?: () => boolean;
    /** Reads the page on screen again: its layouts are named, so that it may come alone, and no route it is reached from. */
    isReread?: boolean;
    shouldApplyNavigation?: () => boolean;
    /** The server sent the visitor elsewhere or found no page, whether or not the answer still applies. */
    onRefused?: () => void;
    prefetched?: Response;
  } & PageRequest,
): Promise<RscClientFetchResponseResult> {
  const shouldApplyNavigation = options.shouldApplyNavigation ?? (() => true);
  const headers = rscRequestHeaders();
  appendAkanRouterStateRequestHeaders(headers, options.currentRouterState);
  if (options.isReread) headers.delete(AKAN_RSC_CURRENT_ROUTE_HEADER);
  const response =
    options.prefetched ??
    (await answeredOrLost(
      fetchKeepingHeaders(
        rscEndpointOf(href, options.buildId),
        //? Followed, a proxy's redirect to a sign-in on another origin would fail as a line that is gone does.
        { headers, credentials: "same-origin", cache: "no-store", redirect: "manual" },
        options.signal,
        globalThis.__AKAN_PAGE_ASKED__?.(),
      ),
      options,
    ));
  if (response.type === "opaqueredirect") throw new RscFetchFailed(response.status, { isForeign: true });
  if (isUnansweredStatus(response.status)) {
    await response.body?.cancel();
    throw new RscFetchFailed(response.status);
  }
  const redirect = response.headers.get("X-Akan-Redirect");
  if (redirect) {
    const method = response.headers.get("X-Akan-Redirect-Method");
    const statusHeader = response.headers.get("X-Akan-Redirect-Status");
    const status = statusHeader ? Number(statusHeader) : undefined;
    const replace = method !== "push" && (options.replaceOnRedirect?.() ?? true);
    options.onRefused?.();
    if (shouldApplyNavigation()) {
      RedirectCircle.sentOn();
      if (RedirectCircle.ends()) throw redirectCircleAt(href);
      await options.navigate?.(redirect, { replace, scrollToTop: true });
    }
    return { type: "redirected", status };
  }
  if (response.status === 404) {
    options.onRefused?.();
    // A view is a whole document whatever patch its trace names; a bare 404 carries `0:null`, a Flight root of null
    // that would commit an empty tree over the document if decoded.
    if (response.headers.get(AKAN_RSC_NOT_FOUND_HEADER) === "view")
      return { type: "response", response, notFound: true };
    await response.body?.cancel();
    return { type: "not-found" };
  }
  if (response.headers.get("X-Akan-Rsc-Partial") === "patch") {
    const patch = readAkanRscPatchMetadataResponseHeaders(response.headers);
    if (!options.currentRouterState && !options.prefetched)
      throw new AkanError("invalidRscResponse", "[rscClient] RSC full fallback returned a patch response");
    if (!patch) {
      await response.body?.cancel();
      return fetchRscNavigationResponse(href, {
        ...options,
        prefetched: undefined,
        currentRouterState: null,
      });
    }
    return { type: "patch", response, patch };
  }
  return { type: "response", response };
}
