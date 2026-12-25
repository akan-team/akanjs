import { getEnv } from "akanjs/base";
import {
  type AkanLocalePrefix,
  getBasePathFromPathname,
  LangChoice,
  LocalePath,
  Logger,
  originFromRequest,
  parseAkanI18nEnv,
  parseBasePaths,
  trimSlashes,
} from "akanjs/common";
import { getRequestRenderSearch, untrackedHeaders, untrackedRequest } from "akanjs/fetch";
import { closeAppOpenedTab } from "./appOpenedTab";
import { ClientRuntimeError } from "./clientRuntimeError";
import { csrLocation } from "./csrLocation";
import { CsrRuntimeParams } from "./csrRuntimeParams";
import { DeepLinkStack } from "./deepLinkStack";
import { Href } from "./href";
import { KeptLang } from "./keptLang";
import { isMcpView } from "./mcpView";
import { type NavigationAttempt, type NavigationGuard, NavigationGuards, NavigationRefused } from "./navigationGuards";
import { type PendingLocation, pendingLocationOf } from "./pendingLocation";
import { redirectMoveOptions } from "./redirectMove";
import { AkanNotFoundError, AkanRedirectError, type RedirectOptions } from "./routeControl";
import { RouterHistory } from "./routerHistory";
import type { PrefetchPriority, RefreshOptions } from "./rscNavigation";
import { serverStepOf } from "./serverMove";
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
  //? `void`: a router written before a prefetch could be withdrawn returns nothing.
  prefetch?: (href: string, priority?: PrefetchPriority) => (() => void) | void;
  /** A CSR app's: hears a `push`, `replace` or `back` as it is made, to lay it at the door of the guard that asked. */
  noteMove?: () => void;
  /** A CSR app's: makes the redirect to `href`, or drops one whose page has redirected already or was left. */
  makeRedirect?: (href: string, options: RouteOptions, make: () => void) => void;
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

export {
  AkanNotFoundError,
  AkanRedirectError,
  isRouteControl,
  type RedirectMethod,
  type RedirectOptions,
  type RedirectStatus,
} from "./routeControl";

const getServerRequestContext = () => ({
  getRequest: untrackedRequest,
  headers: untrackedHeaders,
  renderSearch: getRequestRenderSearch,
});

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
  const { pathname, search, hash } = Href.split(normalized);
  const routePath = `/${trimSlashes(pathname)}`;
  return `${routePath === "/" ? "/" : routePath}${search ? `?${search}` : ""}${hash ? `#${hash}` : ""}`;
};

const splitHref = (href: string) => {
  const { pathname, search, hash } = Href.split(href);
  return { path: normalizeRoutePath(pathname) ?? "/", search, hash };
};
const joinHref = ({ path, search, hash }: { path: string; search: string; hash: string }) =>
  `${path}${search ? `?${search}` : ""}${hash ? `#${hash}` : ""}`;

const normalizeRouteManifestPath = (href: string, prefix = "") => {
  const { path } = splitHref(href);
  const segments = path.split("/").filter(Boolean);
  if (segments[0] === ":lang") segments.shift();
  if (prefix && segments[0] === prefix) segments.shift();
  return segments.length === 0 ? "/" : `/${segments.join("/")}`;
};

/** @internal */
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
  // eslint-disable-next-line eslint/no-control-regex -- the URL parser drops tabs and newlines anywhere and trims leading C0 controls
  const path = pathname.replace(/[\t\n\r]/g, "").replace(/^[\u0000-\u0020/\\]+/, "");
  return `/${path}`;
};
export const getPathInfo = (
  requestUrl: string,
  lang: string,
  prefix: string,
  localePrefix: AkanLocalePrefix | undefined = parseAkanI18nEnv().localePrefix,
) => {
  const { pathname: url, search, hash } = Href.split(requestUrl);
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
  #moves = { made: 0, redirected: 0 };
  #guards = new NavigationGuards();
  #history = new RouterHistory({
    guards: this.#guards,
    asks: () => this.#asks(null),
    routeShown: (href) => this.#routeShown(href),
    landedBack: () => this.postPathChange(this.#getPathInfo(csrLocation.href)),
  });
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
      throw new ClientRuntimeError("clientOnly", "back is only available in client");
    },
    refresh: () => {
      throw new ClientRuntimeError("clientOnly", "refresh is only available in client");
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
    this.#history.ensureState();
    if (options.type === "csr") this.#initCsrClientRouter(options);
    else if (options.side === "client") this.#initSsrClientRouter(options);
    this.isInitialized = true;
    Logger.verbose("Router initialized");
    for (const call of this.#beforeInit.splice(0)) call();
  }
  #initSsrClientRouter(options: SsrClientRouterOption) {
    this.#history.writtenByNavigation = true;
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
        const goingTo = globalThis.__AKAN_PENDING_NAVIGATION__?.entry?.href;
        this.postPathChange(this.#getPathInfo(goingTo ?? location.pathname));
        router.refresh(refreshOptions);
      },
    };
  }
  #initCsrClientRouter(options: CSRClientRouterOption) {
    this.#history.writtenByNavigation = options.router.canGoBack !== undefined;
    const posted = (href: string) => {
      const { path, pathname, hash, href: fullHref } = this.#getPathInfo(href);
      this.postPathChange({ path, pathname, hash });
      return CsrRuntimeParams.carry(fullHref);
    };
    const { noteMove, makeRedirect } = options.router;
    this.#instance = {
      noteMove,
      makeRedirect,
      push: (href: string, routeOptions) => {
        this.#history.askedHref = null;
        return options.router.push(posted(href), routeOptions);
      },
      replace: (href: string, routeOptions) => {
        const to = posted(href);
        const step = serverStepOf(routeOptions);
        if (step) {
          step.change();
          const made = options.router.replace(to, routeOptions);
          step.tell();
          return made;
        }
        this.#history.askedHref = to;
        // for avoiding set state while rendering in redirect
        return new Promise<void>((made) =>
          setTimeout(() => {
            if (this.#history.askedHref === to) this.#history.askedHref = null;
            made(options.router.replace(to, routeOptions));
          }, 0),
        );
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
    if (!this.isInitialized) throw new ClientRuntimeError("routerNotInitialized", "Router is not initialized");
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
    if (this.canGoBack()) this.#history.awaitBack();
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
  resolveDeepLinkStack(href: string) {
    this.#checkInitialized();
    const normalizedHref = normalizeDeepLinkHref(href);
    const { path: linkPath, search, hash } = splitHref(normalizedHref);
    const path = DeepLinkStack.routePathOf(linkPath, this.#prefix, parseAkanI18nEnv().locales);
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
    const target = joinHref({ path, search, hash });
    return dedupedStack.map((candidate, index) => (index === dedupedStack.length - 1 ? target : candidate));
  }
  /** Before init the link waits for it, and the answer is `true`: the manifest that could refuse it is not loaded yet. */
  enterDeepLink(href: string, options: DeepLinkOptions = {}) {
    if (this.#deferredUntilInit(() => this.enterDeepLink(href, options))) return true;
    this.#checkInitialized();
    const { resetStack, ...routeOptions } = options;
    const linkHref = normalizeDeepLinkHref(href);
    const { locales } = parseAkanI18nEnv();
    const [linkPath, currentPath] = [splitHref(linkHref).path, csrLocation.pathname].map((path) =>
      DeepLinkStack.routePathOf(path, this.#prefix, locales),
    );
    //? A running app keeps the screen on view under the link and lays above it only the `stackOn` screens it lacks.
    const stack = resetStack
      ? this.resolveDeepLinkStack(href)
      : [...this.#deepLinks.missingUnder(linkPath, currentPath), linkHref];
    if (stack.length === 0) return false;
    const kind = resetStack ? "replace" : "push";
    const linkLang = DeepLinkStack.localeOf(splitHref(linkHref).path, locales);
    //? Asked once: the steps under the page are one move.
    const enter = () =>
      this.#guarded(kind, linkHref, () => {
        //? A link naming a locale opens in it, as an address does on the web; the language setLang kept stays as it was.
        if (linkLang) this.#lang = linkLang;
        const moved = this.#move(kind, stack[0], routeOptions);
        stack.slice(1).forEach((target, index) => {
          setTimeout(
            () => this.#track(this.#move("push", target, routeOptions)),
            DEEP_LINK_STACK_STEP_DELAY * (index + 1),
          );
        });
        return moved;
      });
    const texts = linkLang && linkLang !== this.#lang ? TranslatorState.get().locales?.pending(linkLang) : null;
    void (texts ? texts.then(enter) : enter());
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
    this.#replaceWith(href, routeOptions, false);
    return undefined as never;
  }
  #replaceWith(href: string, routeOptions: RouteOptions | undefined, isBack: boolean) {
    if (this.#deferredUntilInit(() => this.#replaceWith(href, routeOptions, isBack))) return;
    this.#checkInitialized();
    if (this.#refusesOffsite("replace", href, routeOptions)) return;
    this.#guarded("replace", href, () => this.#move("replace", href, routeOptions), isBack);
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
    this.#moves.made += 1;
    this.#instance.noteMove?.();
    const moved = this.#instance[kind](href, routeOptions);
    this.#history.remember(kind);
    this.#postDevSyncNavigation(kind, href);
    return moved;
  }
  /**
   * Asks `guard` before every in-app move — `push`, `replace`, `back`, a `Link`, the browser's back and forward, the
   * agent's navigate — and keeps the page when it answers `false`; returns the call that removes it. A redirect, a
   * not-found, a locale switch and a move off the origin are not asked. While one decides, a newer move takes the place
   * of the one it decides on and is asked about next. A page holds one with `useNavigationGuard` from `akanjs/webkit`,
   * which lets go while the page is not the current one.
   */
  addNavigationGuard(guard: NavigationGuard) {
    //? The server's router is shared by every request, and nothing navigates there for a guard to keep.
    if (getEnv().side === "server") return () => undefined;
    return this.#guards.add(guard);
  }
  #guarded(
    kind: "push" | "replace" | "back",
    href: string | null,
    move: () => void | Promise<void>,
    isBack = kind === "back",
  ) {
    if (!this.#asks(href)) return this.#track(move());
    const navigation: NavigationAttempt = {
      kind,
      isBack,
      from: this.#routeShown(csrLocation.href),
      to: href === null ? null : joinHref(this.#getPathInfo(href)),
    };
    const verdict = this.#guards.decide(navigation);
    if (verdict === true) return this.#track(move());
    const moved: Promise<void> = Promise.resolve(verdict).then((isAllowed) => {
      if (isAllowed === false) throw new NavigationRefused(navigation);
      if (isAllowed) return move();
      //? What took its place is the last move, or a back or forward of the browser's, which `navigation()` never holds.
      if (this.#navigation !== moved) return this.#navigation;
    });
    this.#track(moved);
  }
  //? A dev screen replaying a sibling's move was asked over there, and a move off the origin unloads the document,
  //? which only `beforeunload` can hold.
  #asks(href: string | null) {
    if (this.#guards.size === 0 || globalThis.__AKAN_DEV_SYNC_NAVIGATION_APPLYING__) return false;
    return href === null || !this.#leavesOrigin(href);
  }
  #routeShown(href: string) {
    return joinHref(this.#getVisiblePathInfo(href));
  }
  /** The last `push`, `replace` or `back`; rejects when a navigation guard or the route refused to move, and follows
   * the newer move that took its place while a guard was deciding. A method, not a getter: through the `router` Proxy a
   * getter would run with the Proxy as `this` and fail on the private field. */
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
    this.#track(Promise.reject(new ClientRuntimeError("offsiteRefused", message)));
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
    return (Number.isInteger(idx) ? (idx as number) : this.#history.idx) > 0;
  }
  backOrFallback(fallbackHref = this.#indexPath, routeOptions?: RouteOptions) {
    if (this.canGoBack()) {
      this.back(routeOptions);
      return undefined as never;
    }
    if (closeAppOpenedTab()) return undefined as never;
    this.#replaceWith(fallbackHref, routeOptions, true);
    return undefined as never;
  }
  /**
   * Leaves a state of the page a `push` opened — a record in `?id=`, a sheet: steps back when the entry under this one
   * is `href`, and rewrites this entry to `href` otherwise. A CSR stack rewrites a push that keeps the pathname rather
   * than stacking it, and a visitor may have opened this address directly, so `back()` alone would leave the page.
   * Only the one entry under this one is looked at, and the rewrite keeps the scroll unless `scrollToTop` is set.
   */
  backOrReplace(href: string, routeOptions?: RouteOptions) {
    if (getEnv().side === "server")
      throw new ClientRuntimeError("clientOnly", "backOrReplace is only available in client side");
    this.#checkInitialized();
    //? A second tap before the first one's back lands still reads this entry, and a second back would leave `href`.
    if (csrLocation.isLeaving()) return undefined as never;
    const { from } = csrLocation.entry();
    const target = this.#getPathInfo(href);
    //? With no fragment `href` names the page, and the entry under is that page at any fragment.
    const under =
      from === undefined ? null : { ...this.#getVisiblePathInfo(from), ...(target.hash ? {} : { hash: "" }) };
    const isUnder = under !== null && this.canGoBack() && CsrRuntimeParams.sameRoute(joinHref(under), joinHref(target));
    if (isUnder) this.back(routeOptions);
    else this.replace(href, { scrollToTop: false, ...routeOptions });
    return undefined as never;
  }
  back(routeOptions?: RouteOptions) {
    if (getEnv().side === "server") throw new ClientRuntimeError("clientOnly", "back is only available in client side");
    this.#checkInitialized();
    this.#guarded("back", null, () => {
      this.#moves.made += 1;
      this.#instance.noteMove?.();
      const moving = this.#instance.back(routeOptions);
      csrLocation.leaving(moving);
      return moving;
    });
    return undefined as never;
  }
  refresh(options?: RefreshOptions) {
    if (getEnv().side === "server")
      throw new ClientRuntimeError("clientOnly", "refresh is only available in client side");
    this.#checkInitialized();
    this.#instance.refresh(options);
    return undefined as never;
  }
  /** Client-side redirects so far: a render that saw this change while it ran redirected instead of drawing. A method
   * for the reason `navigation()` is one. */
  redirectCount(): number {
    return this.#moves.redirected;
  }
  /** Client-side moves so far — push, replace, back, redirect, notFound: a route guard that saw this change sent the
   * visitor elsewhere, so its page does not draw. */
  navigationCount(): number {
    return this.#moves.made;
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
    } else this.#sendTo(method, href);
    return undefined as never;
  }
  #sendTo(method: "push" | "replace", href: string) {
    this.#moves.redirected += 1;
    this.#moves.made += 1;
    const options = redirectMoveOptions();
    const make = () => void this.#instance[method](href, options);
    if (this.#instance.makeRedirect) this.#instance.makeRedirect(href, options, make);
    else make();
  }
  notFound(): never {
    if (getEnv().side === "server") {
      Logger.info(`redirect to:/404`);
      throw new AkanNotFoundError();
    }
    this.#checkInitialized();
    this.#sendTo("replace", "/404");
    return undefined as never;
  }
  /** Keeps `lang` for the next start, as `setLang` does, and leaves the page in the language it is in. */
  async keepLang(lang: string) {
    if (getEnv().side === "server")
      throw new ClientRuntimeError("clientOnly", "keepLang is only available in client side");
    //? Kept, a locale the app has no pages for would only replace one that works.
    if (LangChoice.known(lang, parseAkanI18nEnv().locales)) await KeptLang.remember(lang);
    else Logger.warn(`router.keepLang(${lang}) keeps nothing: it is not one of the app's locales`);
  }
  setLang(lang: string) {
    if (getEnv().side === "server")
      throw new ClientRuntimeError("clientOnly", "setLang is only available in client side");
    this.#checkInitialized();
    void KeptLang.remember(lang);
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
    if (getEnv().side === "server")
      throw new ClientRuntimeError("clientOnly", "getPath is only available in client side");
    return this.routeOf(pathname);
  }
  /**
   * The address the app is going to: the one the last `push` or `replace` is loading, or the one on screen once nothing
   * is. `getPath` and `window.location` keep the old address until the page loading is drawn, so a move that adds to the
   * address is written from this. A move a navigation guard has not let through yet is not in it.
   */
  getDestination(): PendingLocation {
    if (getEnv().side === "server")
      throw new ClientRuntimeError("clientOnly", "getDestination is only available in client side");
    const pending = globalThis.__AKAN_PENDING_NAVIGATION__?.entry?.href;
    const address = this.#history.askedHref ?? (pending === undefined ? csrLocation.href : csrLocation.strip(pending));
    const prefix = this.#isCsr || shouldExposeBasePath() ? this.#prefix : "";
    return pendingLocationOf(address, (href) => this.#getPathInfo(href, prefix).path);
  }
  getFullPath(withLang = true) {
    if (getEnv().side === "server")
      throw new ClientRuntimeError("clientOnly", "getPath is only available in client side");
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
export const router = /* @__PURE__ */ new Proxy({} as Router, {
  get(_target, prop, receiver) {
    const value = Reflect.get(getRouter(), prop, receiver);
    return typeof value === "function" ? value.bind(getRouter()) : value;
  },
});
