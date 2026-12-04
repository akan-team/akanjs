import { getEnv } from "akanjs/base";
import {
  type AkanLocalePrefix,
  getBasePathFromPathname,
  LocalePath,
  Logger,
  originFromRequest,
  parseAkanI18nEnv,
  parseBasePaths,
  trimSlashes,
} from "akanjs/common";
import { closeAppOpenedTab } from "./appOpenedTab";
import { CsrLocation, csrLocation } from "./csrLocation";
import { CsrRuntimeParams } from "./csrRuntimeParams";
import { DeepLinkStack } from "./deepLinkStack";
import { Href } from "./href";
import { isMcpView } from "./mcpView";
import { type NavigationAttempt, type NavigationGuard, NavigationGuards, NavigationRefused } from "./navigationGuards";
import { redirectMoveOptions } from "./redirectMove";
import type { PrefetchPriority, RefreshOptions } from "./rscNavigation";
import { TranslatorState } from "./translatorState";

export interface RouteOptions {
  scrollToTop?: boolean;
  /**
   * Writes the URL and the store's path and search params without asking the server for the page, as for `?peek=`;
   * honoured only when the path stays the same. A server component reading `.search()` sees it at the next full
   * navigation.
   */
  shallow?: boolean;
  /** Lets an absolute URL on another origin through; without it the router refuses one, so a `?redirect=` handed on
   * unchecked cannot send a visitor off-site. */
  external?: boolean;
}
export interface RouteManifest {
  routes: string[];
  /** Per route, the route a deep link lays under it when the app opens on it with nothing behind (`PageConfig.stackOn`). */
  stackOn?: { [route: string]: string };
}
export interface DeepLinkOptions extends RouteOptions {
  resetStack?: boolean;
}

const DEEP_LINK_STACK_STEP_DELAY = 450;

export interface RouterInstance {
  /** May answer a promise that rejects when the route refused to move — see `Router.navigation`. */
  push: (href: string, routeOptions?: RouteOptions) => void | Promise<void>;
  replace: (href: string, routeOptions?: RouteOptions) => void | Promise<void>;
  /** May answer a promise that settles once the back has landed. */
  back: (routeOptions?: RouteOptions) => void | Promise<void>;
  refresh: (options?: RefreshOptions) => void;
  /** Whether `back` has a page to return to; left out, the router reads the index stamped on the history entry. */
  canGoBack?: () => boolean;
  // biome-ignore lint/suspicious/noConfusingVoidType: a router written before a prefetch could be withdrawn returns nothing
  prefetch?: (href: string, priority?: PrefetchPriority) => (() => void) | void;
}
interface RouterOptions {
  prefix?: string;
  lang?: string;
  routeManifest?: RouteManifest | string[];
  indexPath?: string;
}
interface SsrServerRouterOption extends RouterOptions {
  type: "ssr";
  side: "server";
}
interface SsrClientRouterOption extends RouterOptions {
  type: "ssr";
  side: "client";
  router: RouterInstance;
}
interface CSRClientRouterOption extends RouterOptions {
  type: "csr";
  router: RouterInstance;
}
export type RedirectMethod = "replace" | "push";
export type RedirectStatus = 303 | 307 | 308;
export interface RedirectOptions {
  method?: RedirectMethod;
  status?: RedirectStatus;
  /** As `RouteOptions.external`; a target it refuses redirects to the index path instead. */
  external?: boolean;
}

export class AkanRedirectError extends Error {
  readonly digest = "AKAN_REDIRECT";
  constructor(
    readonly location: string,
    readonly method: RedirectMethod = "replace",
    readonly status: RedirectStatus = 307,
  ) {
    super(`Redirect to ${location}`);
    this.name = "AkanRedirectError";
  }
}

export class AkanNotFoundError extends Error {
  readonly digest = "AKAN_NOT_FOUND";
  constructor() {
    super("Not found");
    this.name = "AkanNotFoundError";
  }
}

//? Raised below a route after the first byte, a not-found or redirect is the host's to answer; its subtree draws nothing.
export const isRouteControl = (error: unknown) => {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return digest === "AKAN_NOT_FOUND" || (typeof digest === "string" && digest.startsWith("AKAN_REDIRECT"));
};

function getServerRequestContext() {
  const { untrackedHeaders, untrackedRequest, getRequestRenderSearch } = require("akanjs/fetch");
  return { getRequest: untrackedRequest, headers: untrackedHeaders, renderSearch: getRequestRenderSearch } as {
    getRequest: () => Request | undefined;
    headers: () => Map<string, string>;
    renderSearch: () => string | undefined;
  };
}

const getServerPublicOrigin = () => {
  const request = getServerRequestContext().getRequest();
  return request ? originFromRequest(request.headers, new URL(request.url)) : undefined;
};

const getConfiguredBasePaths = () => new Set(parseBasePaths(process.env.AKAN_PUBLIC_BASE_PATHS));

export const getRequestRoutePath = (lang: string): string | undefined => {
  const request = getEnv().side === "server" ? getServerRequestContext().getRequest() : undefined;
  if (!request) return undefined;
  const { pathname, search } = new URL(request.url);
  const headers = getServerRequestContext().headers();
  const locale = headers.get("x-locale") ?? lang;
  const basePath = getServerBasePath(pathname, locale, headers.get("x-base-path") ?? undefined, "");
  return `${getPathInfo(pathname, locale, basePath).path}${getServerRequestContext().renderSearch() ?? search}`;
};

const shouldExposeBasePath = () => getEnv().operationMode === "local";

const normalizeRoutePath = (path: string | undefined) => {
  const normalized = path?.trim();
  if (!normalized) return undefined;
  const [pathWithoutHash, hash = ""] = normalized.split("#");
  const [pathname, search = ""] = pathWithoutHash.split("?");
  const routePath = `/${trimSlashes(pathname)}`;
  return `${routePath === "/" ? "/" : routePath}${search ? `?${search}` : ""}${hash ? `#${hash}` : ""}`;
};

const splitHref = (href: string) => {
  const [hrefWithoutHash, hash = ""] = href.split("#");
  const [path, search = ""] = hrefWithoutHash.split("?");
  return { path: normalizeRoutePath(path) ?? "/", search, hash };
};

const normalizeRouteManifestPath = (href: string, prefix = "") => {
  const { path } = splitHref(href);
  const segments = path.split("/").filter(Boolean);
  if (segments[0] === ":lang") segments.shift();
  if (prefix && segments[0] === prefix) segments.shift();
  return segments.length === 0 ? "/" : `/${segments.join("/")}`;
};

export const normalizeDeepLinkHref = (
  href: string,
  origin = globalThis.window?.location?.origin ?? "http://localhost",
) => {
  //? Already a path: resolving it against a native shell's `app://localhost` would read the host into it.
  if (href.startsWith("/") && !href.startsWith("//")) return normalizeRoutePath(href) ?? "/";
  const url = new URL(href, origin);
  if (url.protocol === "http:" || url.protocol === "https:") return `${url.pathname}${url.search}${url.hash}`;
  const hostPath = url.hostname ? `/${url.hostname}` : "";
  const pathname = `${hostPath}${url.pathname === "/" ? "" : url.pathname}`;
  return `${normalizeRoutePath(pathname) ?? "/"}${url.search}${url.hash}`;
};

const getServerBasePath = (reqPathname: string, lang: string, headerBasePath: string | undefined, fallback: string) => {
  return (
    getBasePathFromPathname(reqPathname, {
      basePaths: getConfiguredBasePaths(),
      i18n: { locales: [lang], defaultLocale: lang },
      headerBasePath,
    }) ?? fallback
  );
};

declare global {
  var __AKAN_ROUTER__: Router | undefined;
}

const withoutNetworkPath = (pathname: string) => {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the URL parser drops tabs and newlines anywhere and trims leading C0 controls
  const path = pathname.replace(/[\t\n\r]/g, "").replace(/^[\u0000-\u0020/\\]+/, "");
  return `/${path}`;
};
export const getPathInfo = (
  requestUrl: string,
  lang: string,
  prefix: string,
  localePrefix: AkanLocalePrefix | undefined = parseAkanI18nEnv().localePrefix,
) => {
  const [urlWithoutHash, hash = ""] = requestUrl.split("#");
  const [url, search = ""] = urlWithoutHash.split("?");
  const langLength = lang.length + 1;
  const pathWithSubRoute = url === `/${lang}` ? "/" : url.startsWith(`/${lang}/`) ? url.slice(langLength) : url;
  const prefixLength = prefix ? prefix.length + 1 : 0;
  const path = !prefixLength
    ? pathWithSubRoute
    : pathWithSubRoute === `/${prefix}`
      ? "/"
      : pathWithSubRoute.startsWith(`/${prefix}/`)
        ? pathWithSubRoute.slice(prefixLength)
        : pathWithSubRoute;
  const subRoute = prefix ? `/${prefix}` : "";
  const langSegment = LocalePath.segmentOf(lang, { defaultLocale: parseAkanI18nEnv().defaultLocale, localePrefix });
  const appPathname = `${langSegment}${subRoute}${path === "/" ? "" : path}`;
  //? Only explicit http(s) passes through; scheme-relative, backslash and script URLs stay in-app paths: behind the
  //? `/<lang>` segment as written, and with none, stripped of the leading slashes that would take `//host` off-origin.
  const pathname = Href.hasWebScheme(path)
    ? path
    : langSegment || subRoute
      ? appPathname
      : withoutNetworkPath(appPathname);
  const href = `${pathname}${search ? `?${search}` : ""}${hash ? `#${hash}` : ""}`;
  return { path, pathname, hash, search, href };
};
class Router {
  isInitialized: boolean = false;
  #isCsr: boolean = false;
  #prefix = "";
  #lang = parseAkanI18nEnv().defaultLocale;
  #deepLinks = new DeepLinkStack([]);
  #indexPath = "/";
  #navigation: Promise<void> = Promise.resolve();
  #historyIdx = 0;
  //? Each client pushes the entry only once the next page is ready, so a write here would stamp the page being left.
  #historyWrittenByNavigation = false;
  #listensToPopstate: boolean = false;
  #backsAwaitingPopstate = 0;
  #redirects = 0;
  #navigations = 0;
  #guards = new NavigationGuards();
  //? The popstates this router's own `history.go` and an allowed `back` cause, by the entry index each lands on.
  #expectedPops: { idx: number; isAllowed: boolean; onLand?: () => void }[] = [];
  //? A page's mount effects run before the root layout's, and the root layout is what initializes the client router.
  #beforeInit: (() => void)[] = [];
  #frameParentOrigins: string[] | "*" = [];
  #instance: RouterInstance = {
    push: (href: string) => {
      const { href: fullHref } = this.#getPathInfo(href);
      Logger.warn(`router.push(${fullHref}) does not navigate on the server; use router.redirect() there`);
    },
    replace: (href: string) => {
      const { href: fullHref } = this.#getPathInfo(href);
      Logger.warn(`router.replace(${fullHref}) does not navigate on the server; use router.redirect() there`);
    },
    back: () => {
      throw new Error("back is only available in client");
    },
    refresh: () => {
      throw new Error("refresh is only available in client");
    },
  };
  init(options: SsrClientRouterOption | SsrServerRouterOption | CSRClientRouterOption) {
    this.#isCsr = options.type === "csr";
    this.#prefix = options.prefix ?? "";
    this.#lang = options.lang ?? parseAkanI18nEnv().defaultLocale;
    const manifest = Array.isArray(options.routeManifest) ? { routes: options.routeManifest } : options.routeManifest;
    const routePathOf = (path: string) => normalizeRouteManifestPath(path, this.#prefix);
    this.#deepLinks = new DeepLinkStack(
      (manifest?.routes ?? []).map(routePathOf),
      Object.entries(manifest?.stackOn ?? {}).map(([route, under]) => [routePathOf(route), routePathOf(under)]),
    );
    this.#indexPath = splitHref(options.indexPath ?? "/").path;
    if (this.#deepLinks.size > 0 && !this.#deepLinks.has(this.#indexPath)) {
      Logger.info(`[router] indexPath '${this.#indexPath}' was not found in route manifest. Falling back to '/'.`);
      this.#indexPath = "/";
    }
    this.#ensureHistoryState();
    if (options.type === "csr") this.#initCsrClientRouter(options);
    else if (options.side === "client") this.#initSsrClientRouter(options);
    this.isInitialized = true;
    Logger.verbose("Router initialized");
    for (const call of this.#beforeInit.splice(0)) call();
  }
  #initSsrClientRouter(options: SsrClientRouterOption) {
    this.#historyWrittenByNavigation = true;
    const navigate = (method: "push" | "replace") => (href: string, routeOptions?: RouteOptions) => {
      const pathInfo = this.#getPathInfo(href);
      const navigationPathInfo = this.#getNavigationPathInfo(href);
      this.postPathChange(pathInfo);
      return options.router[method](navigationPathInfo.href, routeOptions);
    };
    this.#instance = {
      push: navigate("push"),
      replace: navigate("replace"),
      prefetch: (href, priority) => options.router.prefetch?.(this.#getNavigationPathInfo(href).href, priority),
      back: () => {
        this.#postPathAfterBack();
        return options.router.back();
      },
      refresh: (refreshOptions) => {
        const router = options.router;
        const pathInfo = this.#getPathInfo(location.pathname);
        this.postPathChange(pathInfo);
        router.refresh(refreshOptions);
      },
    };
  }
  #initCsrClientRouter(options: CSRClientRouterOption) {
    this.#historyWrittenByNavigation = options.router.canGoBack !== undefined;
    const posted = (href: string) => {
      const { path, pathname, hash, href: fullHref } = this.#getPathInfo(href);
      this.postPathChange({ path, pathname, hash });
      return CsrRuntimeParams.carry(fullHref);
    };
    this.#instance = {
      push: (href: string, routeOptions) => options.router.push(posted(href), routeOptions),
      replace: (href: string, routeOptions) => {
        const to = posted(href);
        // for avoiding set state while rendering in redirect
        return new Promise<void>((made) => setTimeout(() => made(options.router.replace(to, routeOptions)), 0));
      },
      prefetch: (href, priority) => options.router.prefetch?.(this.#getPathInfo(href).href, priority),
      back: (routeOptions) => {
        this.#postPathAfterBack();
        return options.router.back(routeOptions);
      },
      refresh: (refreshOptions) => {
        const { path, pathname, hash } = this.#getPathInfo(csrLocation.pathname);
        this.postPathChange({ path, pathname, hash });
        options.router.refresh(refreshOptions);
      },
      canGoBack: options.router.canGoBack,
    };
  }
  #checkInitialized() {
    if (!this.isInitialized) throw new Error("Router is not initialized");
  }
  #deferredUntilInit(call: () => void) {
    if (this.isInitialized || getEnv().side === "server") return false;
    this.#track(
      new Promise<void>((resolve, reject) => {
        this.#beforeInit.push(() => {
          const pending = this.#navigation;
          try {
            call();
          } catch (error) {
            Logger.error(`A navigation made before the router was initialized failed: ${String(error)}`);
            reject(error);
            return;
          }
          //? A call that moved nothing left `#navigation` as it found it, which can be this very promise.
          if (this.#navigation === pending) resolve();
          else this.#navigation.then(resolve, reject);
        });
      }),
    );
    return true;
  }

  #ensureHistoryState() {
    if (getEnv().side === "server") return;
    const history = globalThis.window?.history;
    if (!history?.replaceState) return;
    const state = (csrLocation.state ?? {}) as Record<string, unknown>;
    const akanState = (state.__akanRouter ?? {}) as { idx?: number };
    this.#historyIdx = Number.isInteger(akanState.idx) ? (akanState.idx as number) : this.#historyIdx;
    csrLocation.replace({ ...state, __akanRouter: { ...akanState, idx: this.#historyIdx } });
    if (this.#listensToPopstate || !globalThis.window.addEventListener) return;
    this.#listensToPopstate = true;
    //? Expected where history moves: a shell's back that moves nothing must leave none for a later browser back. Kept
    //? with no guard too, since the page it returns to may add one before the pop arrives.
    csrLocation.onBack((idx) => {
      this.#expectedPops.push({ idx, isAllowed: true });
    });
    //? Capturing, so a refused move is undone before a shell's own listener draws the page it landed on.
    globalThis.window.addEventListener("popstate", (event) => this.#onPopstate(event), true);
    globalThis.window.addEventListener("hashchange", () => csrLocation.observe());
  }
  #onPopstate(event: PopStateEvent) {
    const left = csrLocation.entry();
    const landed = CsrLocation.idxOf(event.state);
    const expected = this.#expectedPops.shift();
    if (expected && expected.idx === landed) {
      expected.onLand?.();
      if (expected.isAllowed) this.#landOn(landed);
      else {
        event.stopImmediatePropagation();
        csrLocation.observe();
      }
      return;
    }
    if (expected) for (const dropped of [expected, ...this.#expectedPops.splice(0)]) dropped.onLand?.();
    if (left.idx === undefined || landed === undefined || landed === left.idx || !this.#asks(null)) {
      this.#landOn(landed);
      return;
    }
    const leftIdx = left.idx;
    const navigation: NavigationAttempt = {
      kind: "pop",
      from: this.#routeShown(left.href),
      to: this.#routeShown(csrLocation.href),
    };
    const verdict = this.#guards.decide(navigation);
    if (verdict === true) {
      this.#landOn(landed);
      return;
    }
    event.stopImmediatePropagation();
    const reverted = this.#traverse(landed, leftIdx, false);
    if (verdict === false) return;
    //? A traversal started before the last one lands may cancel it, so the replay waits for the undo.
    void Promise.all([verdict, reverted]).then(([isAllowed]) => {
      if (isAllowed) void this.#traverse(csrLocation.entry().idx ?? leftIdx, landed, true);
    });
  }
  #traverse(from: number, to: number, isAllowed: boolean) {
    return new Promise<void>((onLand) => {
      this.#expectedPops.push({ idx: to, isAllowed, onLand });
      globalThis.window.history.go(to - from);
    });
  }
  #landOn(idx: number | undefined) {
    if (idx !== undefined) this.#historyIdx = idx;
    csrLocation.observe();
    //? The RSC client stamps an entry a fragment link pushed in its own listener, after this one.
    if (idx === undefined) setTimeout(() => csrLocation.observe(), 0);
    if (this.#backsAwaitingPopstate === 0) return;
    this.#backsAwaitingPopstate -= 1;
    this.postPathChange(this.#getPathInfo(csrLocation.href));
  }

  #rememberHistoryState(kind: "push" | "replace") {
    if (getEnv().side === "server" || this.#historyWrittenByNavigation) return;
    const history = globalThis.window?.history;
    if (!history) return;
    if (kind === "push") this.#historyIdx += 1;
    if (!history.replaceState) return;
    const state = (csrLocation.state ?? {}) as Record<string, unknown>;
    const nextState = { ...state, __akanRouter: { ...((state.__akanRouter ?? {}) as object), idx: this.#historyIdx } };
    csrLocation.replace(nextState);
  }

  //? A CSR boot's route table matches on the `/:lang` segment, so it keeps one in every mode.
  #localePrefix(): AkanLocalePrefix {
    return this.#isCsr ? "always" : (parseAkanI18nEnv().localePrefix ?? "always");
  }
  #langSegment(lang = this.#lang) {
    return LocalePath.segmentOf(lang, {
      defaultLocale: parseAkanI18nEnv().defaultLocale,
      localePrefix: this.#localePrefix(),
    });
  }
  #getPathInfo(href: string, prefix = this.#prefix) {
    return getPathInfo(href, this.#lang, prefix, this.#localePrefix());
  }
  #getNavigationPathInfo(href: string) {
    return this.#getPathInfo(href, shouldExposeBasePath() ? this.#prefix : "");
  }
  #getVisiblePathInfo(href: string, lang = this.#lang) {
    return getPathInfo(href, lang, shouldExposeBasePath() ? this.#prefix : "", this.#localePrefix());
  }
  //? `document.referrer` names the last document, not the entry a same-document push left; once history moves, the URL is.
  #postPathAfterBack() {
    if (this.canGoBack()) this.#backsAwaitingPopstate += 1;
  }
  /** Origins besides the page's own that hear `pathChange` when they frame it in production; `"*"` is any parent. */
  setFrameParentOrigins(origins: string[] | "*") {
    this.#frameParentOrigins = origins;
  }
  /** Tells the frame embedding this page where it went: a new path, or a page of a paginated list. */
  postPathChange(change: { path: string; pathname: string; hash: string } | { page: number }) {
    const message =
      "page" in change
        ? { type: "pathChange", page: change.page }
        : { type: "pathChange", path: change.path, pathname: change.pathname, hash: change.hash };
    if (!("page" in change)) Logger.info(`pathChange-start:${change.path}${change.hash ? `#${change.hash}` : ""}`);
    //? An MCP host reads every message from its view as JSON-RPC; this one would arrive as a malformed request.
    if (isMcpView() || window.parent === window) return;
    // A path or hash can carry a token, so only a named cross-origin parent hears it; local dev posts to any frame.
    const targets =
      getEnv().operationMode === "local" || this.#frameParentOrigins === "*"
        ? ["*"]
        : [window.location.origin, ...this.#frameParentOrigins];
    for (const target of targets) window.parent.postMessage(message, target);
  }
  #postDevSyncNavigation(kind: "push" | "replace", href: string) {
    if (globalThis.__AKAN_DEV_SYNC_NAVIGATION_APPLYING__) return;
    const { path, search, hash } = this.#getPathInfo(href);
    globalThis.__AKAN_DEV_SYNC_NAVIGATION__?.(`${path}${search ? `?${search}` : ""}${hash ? `#${hash}` : ""}`, kind);
  }
  //? A universal link carries the page's own path, locale and basePath included; the manifest keeps neither.
  #routePathOfLink(path: string) {
    const segments = path.split("/").filter(Boolean);
    if (segments[0] && (parseAkanI18nEnv().locales as readonly string[]).includes(segments[0])) segments.shift();
    if (this.#prefix && segments[0] === this.#prefix) segments.shift();
    return segments.length ? `/${segments.join("/")}` : "/";
  }
  resolveDeepLinkStack(href: string) {
    this.#checkInitialized();
    const normalizedHref = normalizeDeepLinkHref(href);
    const { path: linkPath, search, hash } = splitHref(normalizedHref);
    const path = this.#routePathOfLink(linkPath);
    if (this.#deepLinks.size > 0 && !this.#deepLinks.has(path)) {
      Logger.info(`[router] deep link target '${path}' was not found in route manifest.`);
      return [];
    }
    const under = this.#deepLinks.underOf(path);
    const stack = under.length ? [...under, path] : this.#deepLinks.prefixesOf(path);
    const baseStack =
      under.length || stack.length > 1 || this.#indexPath === path || stack.includes(this.#indexPath)
        ? stack
        : [this.#indexPath, ...stack];
    const dedupedStack = baseStack.filter((candidate, index) => baseStack.indexOf(candidate) === index);
    const target = `${path}${search ? `?${search}` : ""}${hash ? `#${hash}` : ""}`;
    return dedupedStack.map((candidate, index) => (index === dedupedStack.length - 1 ? target : candidate));
  }
  /** Before init the link waits for it, and the answer is `true`: the manifest that could refuse it is not loaded yet. */
  enterDeepLink(href: string, options: DeepLinkOptions = {}) {
    if (this.#deferredUntilInit(() => this.enterDeepLink(href, options))) return true;
    this.#checkInitialized();
    const { resetStack, ...routeOptions } = options;
    const linkHref = normalizeDeepLinkHref(href);
    const [linkPath, currentPath] = [splitHref(linkHref).path, csrLocation.pathname].map((path) =>
      this.#routePathOfLink(path),
    );
    //? A running app keeps the screen on view under the link and lays above it only the `stackOn` screens it lacks.
    const stack = resetStack
      ? this.resolveDeepLinkStack(href)
      : [...this.#deepLinks.missingUnder(linkPath, currentPath), linkHref];
    if (stack.length === 0) return false;
    const kind = resetStack ? "replace" : "push";
    //? Asked once: the steps under the page are one move.
    this.#guarded(kind, linkHref, () => {
      const moved = this.#move(kind, stack[0], routeOptions);
      stack.slice(1).forEach((target, index) => {
        setTimeout(
          () => this.#track(this.#move("push", target, routeOptions)),
          DEEP_LINK_STACK_STEP_DELAY * (index + 1),
        );
      });
      return moved;
    });
    return true;
  }
  push(href: string, routeOptions?: RouteOptions) {
    if (this.#deferredUntilInit(() => this.push(href, routeOptions))) return undefined as never;
    this.#checkInitialized();
    if (this.#refusesOffsite("push", href, routeOptions)) return undefined as never;
    this.#guarded("push", href, () => this.#move("push", href, routeOptions));
    return undefined as never;
  }
  replace(href: string, routeOptions?: RouteOptions) {
    if (this.#deferredUntilInit(() => this.replace(href, routeOptions))) return undefined as never;
    this.#checkInitialized();
    if (this.#refusesOffsite("replace", href, routeOptions)) return undefined as never;
    this.#guarded("replace", href, () => this.#move("replace", href, routeOptions));
    return undefined as never;
  }
  //? Production only: a dev server compiles each route on its first request, so a prefetch would compile pages unasked.
  /** Returns the call that withdraws the request while it still waits behind others. */
  prefetch(href: string, { priority }: { priority?: PrefetchPriority } = {}): () => void {
    if (process.env.NODE_ENV !== "production" || !this.isInitialized || this.#leavesOrigin(href))
      return () => undefined;
    const withdraw = this.#instance.prefetch?.(href, priority);
    return typeof withdraw === "function" ? withdraw : () => undefined;
  }
  #move(kind: "push" | "replace", href: string, routeOptions?: RouteOptions) {
    this.#navigations += 1;
    const moved = this.#instance[kind](href, routeOptions);
    this.#rememberHistoryState(kind);
    this.#postDevSyncNavigation(kind, href);
    return moved;
  }
  /**
   * Asks `guard` before every in-app move — `push`, `replace`, `back`, a `Link`, the browser's back and forward, the
   * agent's navigate — and keeps the page when it answers `false`; returns the call that removes it. A redirect, a
   * not-found, a locale switch and a move off the origin are not asked. A page holds one with `useNavigationGuard`
   * from `akanjs/webkit`, which lets go while the page is not the current one.
   */
  addNavigationGuard(guard: NavigationGuard) {
    //? The server's router is shared by every request, and nothing navigates there for a guard to keep.
    if (getEnv().side === "server") return () => undefined;
    return this.#guards.add(guard);
  }
  #guarded(kind: "push" | "replace" | "back", href: string | null, move: () => void | Promise<void>) {
    if (!this.#asks(href)) return this.#track(move());
    const navigation: NavigationAttempt = {
      kind,
      from: this.#routeShown(csrLocation.href),
      to: href === null ? null : Router.#routeHref(this.#getPathInfo(href)),
    };
    const verdict = this.#guards.decide(navigation);
    if (verdict === true) return this.#track(move());
    this.#track(
      Promise.resolve(verdict).then((isAllowed) => {
        if (!isAllowed) throw new NavigationRefused(navigation);
        return move();
      }),
    );
  }
  //? A dev screen replaying a sibling's move was asked over there, and a move off the origin unloads the document,
  //? which only `beforeunload` can hold.
  #asks(href: string | null) {
    if (this.#guards.size === 0 || globalThis.__AKAN_DEV_SYNC_NAVIGATION_APPLYING__) return false;
    return href === null || !this.#leavesOrigin(href);
  }
  #routeShown(href: string) {
    return Router.#routeHref(this.#getVisiblePathInfo(href));
  }
  static #routeHref({ path, search, hash }: { path: string; search: string; hash: string }) {
    return `${path}${search ? `?${search}` : ""}${hash ? `#${hash}` : ""}`;
  }
  /** The last `push`, `replace` or `back`; rejects when a navigation guard or the route refused to move. A method, not
   * a getter: through the `router` Proxy a getter would run with the Proxy as `this` and fail on the private field. */
  navigation(): Promise<void> {
    return this.#navigation;
  }
  #leavesOrigin(href: string, external?: boolean) {
    if (external || !Href.hasWebScheme(href)) return false;
    return Href.leavesOrigin(
      href,
      getEnv().side === "server" ? getServerPublicOrigin() : globalThis.window?.location?.href,
    );
  }
  #refusesOffsite(method: "push" | "replace", href: string, routeOptions?: RouteOptions) {
    if (!this.#leavesOrigin(href, routeOptions?.external)) return false;
    const message = `router.${method}(${href}) leaves this origin and was refused; pass { external: true } to leave on purpose`;
    Logger.warn(message);
    this.#track(Promise.reject(new Error(message)));
    return true;
  }
  #track(result: void | Promise<void>) {
    this.#navigation = Promise.resolve(result);
    // Observed here so a refusal nobody awaited is not an unhandled rejection; `navigation()` still rejects.
    void this.#navigation.catch(() => undefined);
  }
  canGoBack() {
    if (getEnv().side === "server") return false;
    const fromStack = this.#instance.canGoBack?.();
    if (fromStack !== undefined) return fromStack;
    const state = globalThis.window?.history
      ? (csrLocation.state as { __akanRouter?: { idx?: unknown } } | null)
      : null;
    const idx = state?.__akanRouter?.idx;
    return (Number.isInteger(idx) ? (idx as number) : this.#historyIdx) > 0;
  }
  backOrFallback(fallbackHref = this.#indexPath, routeOptions?: RouteOptions) {
    if (this.canGoBack()) {
      this.back(routeOptions);
      return undefined as never;
    }
    if (closeAppOpenedTab()) return undefined as never;
    this.replace(fallbackHref, routeOptions);
    return undefined as never;
  }
  /**
   * Leaves a state of the page a `push` opened — a record in `?id=`, a sheet: steps back when the entry under this one
   * is `href`, and rewrites this entry to `href` otherwise. A CSR stack rewrites a push that keeps the pathname rather
   * than stacking it, and a visitor may have opened this address directly, so `back()` alone would leave the page.
   * Only the one entry under this one is looked at, and the rewrite keeps the scroll unless `scrollToTop` is set.
   */
  backOrReplace(href: string, routeOptions?: RouteOptions) {
    if (getEnv().side === "server") throw new Error("backOrReplace is only available in client side");
    this.#checkInitialized();
    //? A second tap before the first one's back lands still reads this entry, and a second back would leave `href`.
    if (csrLocation.isLeaving()) return undefined as never;
    const { from } = csrLocation.entry();
    const target = this.#getPathInfo(href);
    //? With no fragment `href` names the page, and the entry under is that page at any fragment.
    const under =
      from === undefined ? null : { ...this.#getVisiblePathInfo(from), ...(target.hash ? {} : { hash: "" }) };
    const isUnder =
      under !== null &&
      this.canGoBack() &&
      CsrRuntimeParams.sameRoute(Router.#routeHref(under), Router.#routeHref(target));
    if (isUnder) this.back(routeOptions);
    else this.replace(href, { scrollToTop: false, ...routeOptions });
    return undefined as never;
  }
  back(routeOptions?: RouteOptions) {
    if (getEnv().side === "server") throw new Error("back is only available in client side");
    this.#checkInitialized();
    this.#guarded("back", null, () => {
      this.#navigations += 1;
      const moving = this.#instance.back(routeOptions);
      csrLocation.leaving(moving);
      return moving;
    });
    return undefined as never;
  }
  refresh(options?: RefreshOptions) {
    if (getEnv().side === "server") throw new Error("refresh is only available in client side");
    this.#checkInitialized();
    this.#instance.refresh(options);
    return undefined as never;
  }
  /** Client-side redirects so far: a render that saw this change while it ran redirected instead of drawing. A method
   * for the reason `navigation()` is one. */
  redirectCount(): number {
    return this.#redirects;
  }
  /** Client-side moves so far — push, replace, back, redirect, notFound: a route guard that saw this change sent the
   * visitor elsewhere, so its page does not draw. */
  navigationCount(): number {
    return this.#navigations;
  }
  redirect(target: string, options: RedirectOptions = {}): never {
    const method = options.method ?? "replace";
    const status = options.status ?? 307;
    //? A guard that redirects must still leave the page, so a refused target lands on the index rather than staying.
    const offsite = this.#leavesOrigin(target, options.external);
    if (offsite)
      Logger.warn(
        `router.redirect(${target}) leaves this origin, so it redirects to ${this.#indexPath} instead; pass { external: true } to leave on purpose`,
      );
    const href = offsite ? this.#indexPath : target;
    if (getEnv().side === "server") {
      const { getRequest, headers: requestHeaders } = getServerRequestContext();
      const h = requestHeaders();
      const req = getRequest();
      const reqPathname = req ? new URL(req.url).pathname : "";
      const langFromPath = reqPathname.split("/").find(Boolean);
      const lang = (h.get("x-locale") ?? langFromPath ?? this.#lang) as string;
      const basePath = getServerBasePath(reqPathname, lang, h.get("x-base-path") ?? undefined, this.#prefix);
      const { pathname, href: fullHref } = getPathInfo(
        href,
        lang,
        shouldExposeBasePath() ? basePath : "",
        this.#localePrefix(),
      );
      Logger.info(`redirect to:${pathname}`);
      throw new AkanRedirectError(fullHref, method, status);
    } else {
      this.#redirects += 1;
      this.#navigations += 1;
      this.#instance[method](href, redirectMoveOptions());
    }
    return undefined as never;
  }
  notFound(): never {
    if (getEnv().side === "server") {
      Logger.info(`redirect to:/404`);
      throw new AkanNotFoundError();
    }
    this.#checkInitialized();
    this.#redirects += 1;
    this.#navigations += 1;
    this.#instance.replace("/404", redirectMoveOptions());
    return undefined as never;
  }
  setLang(lang: string) {
    if (getEnv().side === "server") throw new Error("setLang is only available in client side");
    this.#checkInitialized();
    const i18n = { ...parseAkanI18nEnv(), localePrefix: this.#localePrefix() };
    const currentLang = LocalePath.split(csrLocation.pathname, i18n).locale ?? this.#lang;
    const { path, search, hash } = this.#getVisiblePathInfo(csrLocation.href, currentLang);
    const move = () => {
      this.#lang = lang;
      this.#instance.replace(`${path}${search ? `?${search}` : ""}${hash ? `#${hash}` : ""}`);
    };
    //? A page renders its texts as it is drawn, so the turn waits for a locale whose file is still out; one that
    //? failed to load turns anyway, and the frame asks for it again.
    const texts = TranslatorState.get().locales?.pending(lang);
    if (texts) void texts.then(move);
    else move();
    return undefined as never;
  }
  /** A pathname without its locale and base-path segments; unlike `getPath`, it needs no browser. */
  routeOf(pathname: string, lang = this.#lang) {
    return getPathInfo(pathname, lang, this.#prefix).path;
  }
  getPath(pathname = csrLocation.pathname) {
    if (getEnv().side === "server") throw new Error("getPath is only available in client side");
    return this.routeOf(pathname);
  }
  getFullPath(withLang = true) {
    if (getEnv().side === "server") throw new Error("getPath is only available in client side");
    const path = `${this.#prefix}${this.getPath()}`;
    return withLang ? `${this.#langSegment()}/${path}`.replace(/^\/+/, "/") : path;
  }
  getPrefix() {
    return this.#prefix;
  }
  getPrefixedPath(path: string) {
    return this.#prefix ? `${this.#lang ? this.#langSegment() : ""}/${this.#prefix}${path}` : path;
  }
}
const browserRouter = () => {
  if (!globalThis.__AKAN_ROUTER__) globalThis.__AKAN_ROUTER__ = new Router();
  return globalThis.__AKAN_ROUTER__;
};

let serverRouter: Router | undefined;
const getRouter = () => {
  if (getEnv().side !== "server") return browserRouter();
  serverRouter ??= new Router();
  return serverRouter;
};

/** Akan navigation singleton that normalizes language/base-path prefixes before routing. */
export const router = new Proxy({} as Router, {
  get(_target, prop, receiver) {
    const value = Reflect.get(getRouter(), prop, receiver);
    return typeof value === "function" ? value.bind(getRouter()) : value;
  },
});
