import { VisitorMove } from "./visitorMove";

/** `"low"` waits behind every `"high"` request, as a link that merely came into view does behind one pointed at. */
export type PrefetchPriority = "high" | "low";

export interface RefreshOptions {
  /**
   * `"page"` renders the page again and leaves its layouts and its guards' verdict as they are, for a change only the
   * page shows. Default `"all"`: the guards, every layout and the page. A hint on the web, where one request answers
   * the whole route.
   */
  scope?: "all" | "page";
}

declare global {
  var __AKAN_RSC_CLEAR_CACHE__: (() => void) | undefined;
  var __AKAN_RSC_IS_FROM_CACHE__: (() => boolean) | undefined;
  /**
   * `replayed` reads again a page shown from memory: the other kept pages stay, and so does this one if it fails.
   * `isForRest` stands in for the rest of a document that broke off, and is called off when that comes after all.
   */
  var __AKAN_RSC_REFRESH__:
    | ((options?: { buildId?: number; replayed?: boolean; isForRest?: boolean }) => Promise<void>)
    | undefined;
  /** Tells the person that what they asked for did not come, a page or a script; the page on screen stays. */
  var __AKAN_RSC_MOVE_UNANSWERED__: (() => void) | undefined;
  /** The dev client's reload, which waits for a restarting server; absent in production. */
  var __AKAN_DEV_RELOAD__: (() => unknown) | undefined;
  var __AKAN_RSC_PREFETCH__: ((href: string, priority?: PrefetchPriority) => () => void) | undefined;
  var __AKAN_RSC_NAVIGATE__:
    | ((
        href: string,
        options?: {
          replace?: boolean;
          scrollToTop?: boolean;
          scrollY?: number;
          /** The same page in another language: it stays where it is scrolled to. */
          staysInPlace?: boolean;
          shallow?: boolean;
          /** Back or Forward: the history entry is already the target's. */
          traversal?: boolean;
          /** The page an entry whose query was changed in place was written over. */
          rendered?: string;
          /** What the visitor pressed to ask for it: the RSC client is a bundle of its own and cannot see that. */
          press?: object | null;
        },
      ) => Promise<void>)
    | undefined;
  var __AKAN_DEV_SYNC_NAVIGATION__: ((href: string, kind: "push" | "replace" | "back" | "pop") => void) | undefined;
  var __AKAN_DEV_SYNC_NAVIGATION_APPLYING__: boolean | undefined;
  var __AKAN_GET_SYNC_ROUTE_HREF__: ((href: string) => string) | undefined;
}

/** @internal */
export const clearRscNavigationCache = () => {
  globalThis.__AKAN_RSC_CLEAR_CACHE__?.();
};

/** @internal True when the page on screen was replayed from the RSC navigation cache, so its hydrated data may be stale. */
export const isRscNavigationFromCache = () => globalThis.__AKAN_RSC_IS_FROM_CACHE__?.() ?? false;

/** @internal */
export const navigateRsc = (
  href: string,
  options?: { replace?: boolean; scrollToTop?: boolean; shallow?: boolean },
) => {
  return globalThis.__AKAN_RSC_NAVIGATE__?.(href, { ...options, press: VisitorMove.press });
};

/** @internal */
export const prefetchRsc = (href: string, priority?: PrefetchPriority) =>
  globalThis.__AKAN_RSC_PREFETCH__?.(href, priority);

/** @internal */
export const refreshRsc = () => {
  return globalThis.__AKAN_RSC_REFRESH__?.();
};
