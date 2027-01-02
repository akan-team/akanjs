import { getEnv } from "akanjs/base";
import { LangChoice, LocalePath, Logger, parseAkanI18nEnv } from "akanjs/common";
import { ReadRound } from "../fetch/client/readRound";
import { closeAppOpenedTab } from "./appOpenedTab";
import { ClientRuntimeError } from "./clientRuntimeError";
import { csrLocation } from "./csrLocation";
import { CsrRuntimeParams } from "./csrRuntimeParams";
import { DeepLinks } from "./deepLinks";
import { KeptLang } from "./keptLang";
import { langTurnOptions } from "./langTurn";
import { isMcpView } from "./mcpView";
import type { NavigationGuard } from "./navigationGuards";
import { type PendingLocation, pendingLocationOf } from "./pendingLocation";
import { redirectMoveOptions } from "./redirectMove";
import { getRequestScope } from "./requestRoute";
import { AkanNotFoundError, AkanRedirectError, type RedirectOptions } from "./routeControl";
import { getPathInfo, isSamePath, joinHref, splitHref } from "./routePath";
import { RouterAddress } from "./routerAddress";
import { RouterHistory } from "./routerHistory";
import { RouterMoves } from "./routerMoves";
import type { PrefetchPriority, RefreshOptions } from "./rscNavigation";
import { serverStepOf } from "./serverMove";
import { TranslatorState } from "./translatorState";
import { VisitorMove } from "./visitorMove";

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
  noteMove?: (options?: RouteOptions) => void;
  /** A CSR app's: the address of the page on screen, which the browser's own back has left before the page slides away. */
  shownHref?: () => string;
  /** A CSR app's: lays the pages under a deep link in the one move that opens it; without it each is opened in turn. */
  laysUnder?: boolean;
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

export { getRequestRoutePath } from "./requestRoute";
export { getPathInfo, normalizeDeepLinkHref } from "./routePath";

declare global {
  var __AKAN_ROUTER__: Router | undefined;
}

class Router {
  isInitialized: boolean = false;
  #address = new RouterAddress();
  #moves: RouterMoves = new RouterMoves({
    address: this.#address,
    isInitialized: () => this.isInitialized,
    undoing: () => this.#history.undoing,
    shownHref: () => this.#history.shownHref,
    canGoBack: () => this.canGoBack(),
  });
  #deepLinks = new DeepLinks({
    address: this.#address,
    moves: this.#moves,
    move: (kind, href, routeOptions) => this.#move(kind, href, routeOptions),
    laysUnder: () => !!this.#instance.laysUnder,
  });
  #history: RouterHistory = new RouterHistory({
    guards: this.#moves.guards,
    asks: () => this.#moves.asks(null),
    routeShown: (href) => this.#address.routeShown(href),
    landedBack: () => this.postPathChange(this.#address.pathInfo(csrLocation.href)),
  });
  #frameParentOrigins: string[] | "*" = [];
  #instance: RouterInstance = {
    push: (href: string) => {
      const { href: fullHref } = this.#address.pathInfo(href);
      Logger.warn(`router.push(${fullHref}) does not navigate on the server; use router.redirect() there`);
    },
    replace: (href: string) => {
      const { href: fullHref } = this.#address.pathInfo(href);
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
    this.#address.isCsr = options.type === "csr";
    this.#address.prefix = options.prefix ?? "";
    this.#address.lang = options.lang ?? parseAkanI18nEnv().defaultLocale;
    this.#deepLinks.readManifest(options.routeManifest, options.indexPath);
    this.#history.ensureState();
    if (options.type === "csr") this.#initCsrClientRouter(options);
    else if (options.side === "client") this.#initSsrClientRouter(options);
    this.isInitialized = true;
    Logger.verbose("Router initialized");
    this.#moves.runDeferred();
  }
  #initSsrClientRouter(options: SsrClientRouterOption) {
    this.#history.writtenByNavigation = true;
    const navigate = (method: "push" | "replace") => (href: string, routeOptions?: RouteOptions) => {
      const pathInfo = this.#address.pathInfo(href);
      const navigationPathInfo = this.#address.visiblePathInfo(href);
      this.postPathChange(pathInfo);
      return options.router[method](navigationPathInfo.href, routeOptions);
    };
    this.#instance = {
      push: navigate("push"),
      replace: navigate("replace"),
      prefetch: (href, priority) => options.router.prefetch?.(this.#address.visiblePathInfo(href).href, priority),
      back: () => {
        this.#postPathAfterBack();
        return options.router.back();
      },
      refresh: (refreshOptions) => {
        const router = options.router;
        const goingTo = globalThis.__AKAN_PENDING_NAVIGATION__?.entry?.href;
        this.postPathChange(this.#address.pathInfo(goingTo ?? location.pathname));
        router.refresh(refreshOptions);
      },
    };
  }
  #initCsrClientRouter(options: CSRClientRouterOption) {
    this.#history.writtenByNavigation = options.router.canGoBack !== undefined;
    const posted = (href: string) => {
      const { path, pathname, hash, href: fullHref } = this.#address.pathInfo(href);
      this.postPathChange({ path, pathname, hash });
      return CsrRuntimeParams.carry(fullHref);
    };
    const { noteMove, makeRedirect, laysUnder, shownHref } = options.router;
    const asked = new Set<() => void>();
    //? A replace begins a timer turn after it is asked, and a move asked in between is the later one.
    const beginAsked = (last?: () => void) => {
      for (const begin of [...asked]) {
        begin();
        if (begin === last) return;
      }
    };
    /** The page each press has left at once, by its own move or by one asked for before it, which is begun first: what
     * the press goes on to write on its address is dropped. */
    const leftIn = new WeakMap<object, string>();
    const makeAtOnce = <Made>(move: () => Made): Made => {
      const { press } = VisitorMove;
      const { pathname } = csrLocation;
      beginAsked();
      const made = move();
      if (press && csrLocation.pathname !== pathname) leftIn.set(press, pathname);
      return made;
    };
    this.#instance = {
      noteMove,
      makeRedirect,
      laysUnder,
      shownHref,
      push: (href: string, routeOptions) => makeAtOnce(() => options.router.push(posted(href), routeOptions)),
      replace: (href: string, routeOptions) => {
        const left = VisitorMove.press && leftIn.get(VisitorMove.press);
        if (left && routeOptions?.shallow && isSamePath(this.#address.pathInfo(href).pathname, left)) return;
        const to = posted(href);
        const step = serverStepOf(routeOptions);
        if (step) {
          step.change();
          const made = options.router.replace(to, routeOptions);
          step.tell();
          return made;
        }
        this.#history.askedHref = to;
        const { press } = VisitorMove;
        const isRewrite = this.#keepsPage(href, routeOptions);
        // for avoiding set state while rendering in redirect
        return new Promise<void>((made) => {
          const begin = () => {
            clearTimeout(timer);
            asked.delete(begin);
            if (this.#history.askedHref === to) this.#history.askedHref = null;
            //? Its page came off the screen in between, and a shallow replace takes the place of no other.
            const isOutdated = isRewrite && !this.#keepsPage(href, routeOptions);
            made(isOutdated ? undefined : VisitorMove.as(press, () => options.router.replace(to, routeOptions)));
          };
          asked.add(begin);
          const timer = setTimeout(() => beginAsked(begin), 0);
        });
      },
      prefetch: (href, priority) => options.router.prefetch?.(this.#address.pathInfo(href).href, priority),
      back: (routeOptions) =>
        makeAtOnce(() => {
          this.#postPathAfterBack();
          return options.router.back(routeOptions);
        }),
      refresh: (refreshOptions) => {
        const { path, pathname, hash } = this.#address.pathInfo(csrLocation.pathname);
        this.postPathChange({ path, pathname, hash });
        options.router.refresh(refreshOptions);
      },
      canGoBack: options.router.canGoBack,
    };
  }
  #checkInitialized() {
    if (!this.isInitialized) throw new ClientRuntimeError("routerNotInitialized", "Router is not initialized");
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
    const { path, search, hash } = this.#address.pathInfo(href);
    globalThis.__AKAN_DEV_SYNC_NAVIGATION__?.(`${path}${search ? `?${search}` : ""}${hash ? `#${hash}` : ""}`, kind);
  }
  resolveDeepLinkStack(href: string) {
    this.#checkInitialized();
    return this.#deepLinks.stackOf(href);
  }
  /** Before init the link waits for it, and the answer is `true`: the manifest that could refuse it is not loaded yet. */
  enterDeepLink(href: string, options: DeepLinkOptions = {}) {
    if (this.#moves.deferredUntilInit(() => this.enterDeepLink(href, options))) return true;
    this.#checkInitialized();
    return this.#deepLinks.enter(href, options);
  }
  push(href: string, routeOptions?: RouteOptions) {
    if (this.#moves.deferredUntilInit(() => this.push(href, routeOptions))) return undefined as never;
    this.#checkInitialized();
    if (this.#moves.refusesOffsite("push", href, routeOptions?.external)) return undefined as never;
    this.#moves.guarded("push", href, () => this.#move("push", href, routeOptions));
    return undefined as never;
  }
  replace(href: string, routeOptions?: RouteOptions) {
    this.#replaceWith(href, routeOptions, false);
    return undefined as never;
  }
  #replaceWith(href: string, routeOptions: RouteOptions | undefined, isBack: boolean) {
    if (this.#moves.deferredUntilInit(() => this.#replaceWith(href, routeOptions, isBack))) return;
    this.#checkInitialized();
    if (this.#moves.refusesOffsite("replace", href, routeOptions?.external)) return;
    const isWrite = this.#keepsPage(href, routeOptions);
    //? A guard may think until the page that wrote its address is gone.
    const move = () =>
      isWrite && !this.#keepsPage(href, routeOptions) ? undefined : this.#move("replace", href, routeOptions);
    const make = () => (isBack ? move() : this.#deepLinks.makeAfterStep(move));
    this.#moves.guarded("replace", href, make, { isBack, isWrite });
  }
  //? Production only: a dev server compiles each route on its first request, so a prefetch would compile pages unasked.
  /** Returns the call that withdraws the request while it still waits behind others. */
  prefetch(href: string, { priority }: { priority?: PrefetchPriority } = {}): () => void {
    if (process.env.NODE_ENV !== "production" || !this.isInitialized || this.#address.leavesOrigin(href))
      return () => undefined;
    const withdraw = this.#instance.prefetch?.(href, priority);
    return typeof withdraw === "function" ? withdraw : () => undefined;
  }
  #move(kind: "push" | "replace", href: string, routeOptions?: RouteOptions) {
    this.#moves.made += 1;
    const { noteMove } = this.#instance;
    //? The guard that asked is told by the options, which a move has to carry for that.
    const options = noteMove ? (routeOptions ?? {}) : routeOptions;
    if (noteMove && !this.#keepsPage(href, options)) noteMove(options);
    const moved = this.#instance[kind](href, options);
    this.#history.remember(kind);
    this.#postDevSyncNavigation(kind, href);
    return moved;
  }
  //? A shallow move writes the address of the page on screen and leaves it drawn, so it is no guard's refusal of it.
  #keepsPage(href: string, routeOptions?: RouteOptions) {
    if (!routeOptions?.shallow || getEnv().side !== "client") return false;
    const shownHref = this.#instance.shownHref?.() ?? this.#history.shownHref;
    return isSamePath(this.#address.pathInfo(href).pathname, splitHref(shownHref).path);
  }
  /**
   * Asks `guard` before every in-app move — `push`, `replace`, `back`, a `Link`, the browser's back and forward, the
   * agent's navigate — and keeps the page when it answers `false`; returns the call that removes it. A redirect, a
   * not-found, a locale switch and a move off the origin are not asked. While one decides, a newer move takes the place
   * of the one it decides on and is asked about next; an address a page writes by itself does not, and a `replace` of
   * the same press is asked about once that one is made or refused. A page holds one with `useNavigationGuard` from
   * `akanjs/webkit`, which lets go while the page is not the current one.
   */
  addNavigationGuard(guard: NavigationGuard) {
    //? The server's router is shared by every request, and nothing navigates there for a guard to keep.
    if (getEnv().side === "server") return () => undefined;
    return this.#moves.guards.add(guard);
  }
  /** The last `push`, `replace` or `back`; rejects when a navigation guard or the route refused to move, and follows
   * the newer move that took its place while a guard was deciding. A method, not a getter: through the `router` Proxy a
   * getter would run with the Proxy as `this` and fail on the private field. */
  navigation(): Promise<void> {
    return this.#moves.last;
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
  backOrFallback(fallbackHref = this.#deepLinks.indexPath, routeOptions?: RouteOptions) {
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
    const target = this.#address.pathInfo(href);
    //? With no fragment `href` names the page, and the entry under is that page at any fragment.
    const under =
      from === undefined ? null : { ...this.#address.visiblePathInfo(from), ...(target.hash ? {} : { hash: "" }) };
    const isUnder = under !== null && this.canGoBack() && CsrRuntimeParams.sameRoute(joinHref(under), joinHref(target));
    if (isUnder) this.back(routeOptions);
    else this.replace(href, { scrollToTop: false, ...routeOptions });
    return undefined as never;
  }
  back(routeOptions?: RouteOptions) {
    if (getEnv().side === "server") throw new ClientRuntimeError("clientOnly", "back is only available in client side");
    this.#checkInitialized();
    this.#moves.guarded("back", null, () => {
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
    ReadRound.begin();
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
    const offsite = !options.external && this.#address.leavesOrigin(target);
    if (offsite)
      Logger.warn(
        `router.redirect(${target}) leaves this origin, so it redirects to ${this.#deepLinks.indexPath} instead; pass { external: true } to leave on purpose`,
      );
    const href = offsite ? this.#deepLinks.indexPath : target;
    if (!process.browser && getEnv().side === "server") {
      const { lang, basePath } = getRequestScope(this.#address.lang, this.#address.prefix);
      const { pathname, href: fullHref } = this.#address.visiblePathInfo(href, lang, basePath);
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
    const i18n = { ...parseAkanI18nEnv(), localePrefix: this.#address.localePrefix };
    const currentLang = LocalePath.split(csrLocation.pathname, i18n).locale ?? this.#address.lang;
    const { path, search, hash } = this.#address.visiblePathInfo(csrLocation.href, currentLang);
    const move = () => {
      this.#address.lang = lang;
      const href = `${path}${search ? `?${search}` : ""}${hash ? `#${hash}` : ""}`;
      this.#instance.replace(href, langTurnOptions(hash));
    };
    //? A page renders its texts as it is drawn, so the turn waits for a locale whose file is still out; one that
    //? failed to load turns anyway, and the frame asks for it again.
    const texts = TranslatorState.get().locales?.pending(lang);
    if (texts) void texts.then(move);
    else move();
    return undefined as never;
  }
  /** A pathname without its locale and base-path segments; unlike `getPath`, it needs no browser. */
  routeOf(pathname: string, lang = this.#address.lang) {
    return getPathInfo(pathname, lang, this.#address.prefix).path;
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
    return pendingLocationOf(
      address,
      (href) => (this.#address.isCsr ? this.#address.pathInfo(href) : this.#address.visiblePathInfo(href)).path,
    );
  }
  /** The current route with its base path, which a deployed app's address leaves out, and its locale. */
  getFullPath(withLang = true) {
    if (getEnv().side === "server")
      throw new ClientRuntimeError("clientOnly", "getFullPath is only available in client side");
    return this.#address.fullPath(csrLocation.pathname, withLang);
  }
  getPrefix() {
    return this.#address.prefix;
  }
  getPrefixedPath(path: string) {
    return this.#address.prefix
      ? `${this.#address.lang ? this.#address.langSegment : ""}/${this.#address.prefix}${path}`
      : path;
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
