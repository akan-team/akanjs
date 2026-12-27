"use client";
import { type ClientEnv, dayjs, getEnv, logo } from "akanjs/base";
import {
  cn,
  csrLocation,
  type CsrPageType,
  debugFrame,
  defaultPageState,
  Device,
  fetch,
  frameScopeContext,
  getCookie,
  getPathInfo,
  Href,
  initAuth,
  isMcpView,
  isNativeApp,
  keptPageActivityContext,
  keptPathContext,
  type Location,
  msg,
  navigateRsc,
  type PageActivity,
  pageActivityContext,
  type PageState,
  pathContext,
  type PathRoute,
  prefetchRsc,
  refreshRsc,
  router,
  type RouteViewport,
  setCookie,
  ShellState,
  type TransitionStyle,
  Translator,
  useCsr,
  ViewportMeta,
} from "akanjs/client";
import { Logger, parseSearchParams } from "akanjs/common";
import type { AkanTheme } from "akanjs/fetch";
import type { SerializedSignal } from "akanjs/signal";
import { useVisualViewportFrame } from "akanjs/webkit";
import {
  Children,
  type ElementType,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { followTabAccount } from "../../client/cookie";
import { mergedStyle } from "../../client/mergedStyle";
import { NativeThemeColor } from "../../client/nativeThemeColor";
import type { PageNotices } from "../../client/pageNotices";
import { PendingNavigation } from "../../client/pendingNavigation";
import { readRscRoutePatch, subscribeRscRoutePatch } from "../../client/rscRoutePatch";
import { FrameRootVars } from "../../webkit/FrameRootVars";
import { useTransitionStore } from "../../webkit/useTransitionStore";
import { getFrameCssVars, isResponsiveFrame } from "./Common";
import { isSamePathValue } from "./isSamePathValue";
import { Messages } from "./Messages";
import { MoveAfterBack } from "./MoveAfterBack";
import { Reconnect } from "./Reconnect";

export const Client = () => {
  return null;
};
interface ClientWrapperProps {
  children: ReactNode;
  theme?: AkanTheme;
  lang?: string;
  path?: string;
  /** `lang` is the locale the server rendered in, whose dictionary the RSC client loads before it commits. */
  serverLocale?: boolean;
  signals?: SerializedSignal[];
  reconnect?: boolean;
}
export const ClientWrapper = ({
  children,
  theme,
  lang = "en",
  path,
  serverLocale,
  signals = [],
  reconnect = true,
}: ClientWrapperProps) => {
  //? Browser-only: Fizz renders this too, in a process whose concurrent requests share the translator state, and
  //? there `usePage()` resolves from the request instead.
  if (typeof window !== "undefined") {
    // The server-resolved locale is the truth for `l()`: under base-path routing the URL segment is not.
    if (serverLocale) {
      Translator.setActiveLocale(lang);
      //? In render: the page below hydrates the dates the server wrote in this locale before any effect runs.
      dayjs.locale(lang);
    }
    Translator.setActivePath(path);
  }
  useEffect(() => {
    Translator.markHydrated();
  }, [path]);
  useEffect(() => {
    if (serverLocale && !Translator.hasLocale(lang))
      Logger.error(`[i18n] the page was rendered in "${lang}", but that dictionary never reached the browser`);
  }, [serverLocale, lang]);
  useLayoutEffect(() => {
    Logger.rawLog(logo);
  }, []);
  return (
    <>
      {Children.toArray(children)}
      {reconnect && !isMcpView() ? <Reconnect key="reconnect" /> : null}
    </>
  );
};
Client.Wrapper = ClientWrapper;

interface ClientPathWrapperProps extends Omit<HTMLAttributes<HTMLDivElement>, "style"> {
  //? CSR passes `animated.div` for its springs; a server-rendered page has none, so it stays a plain `div` without
  //? react-spring in the bundle every page loads.
  frame?: ElementType;
  bind?: () => HTMLAttributes<HTMLDivElement>;
  //? Asked of the CSR frame: importing the slide here would load it into every page a server draws, which never slides.
  swipesBack?: () => boolean;
  wrapperRef?: RefObject<HTMLDivElement | null> | null;
  pageType?: CsrPageType;
  pageKey?: string;
  activity?: PageActivity;
  /** `kept` around a layout that keeps: its readers take its own contexts, which the pages under it never read. */
  scope?: "page" | "kept";
  location?: Location;
  initialHref?: string;
  initialPath?: string;
  initialPathname?: string;
  initialParams?: Record<string, string>;
  initialSearch?: string;
  initialSearchParams?: Record<string, string | string[]>;
  initialHash?: string;
  initialPageState?: PageState;
  style?: TransitionStyle;
  prefix?: string;
  children?: ReactNode;
  layoutStyle?: "web" | "mobile";
}
//? No prefix stripped: `initialPath` is the locale proxy's x-path, which keeps a base path, so a patched path does too.
const patchedPathInfo = (href: string, lang: string) => {
  const url = new URL(href, "http://localhost");
  return getPathInfo(`${url.pathname}${url.search}${url.hash}`, lang, "");
};

export const ClientPathWrapper = ({
  className,
  frame: Frame = "div",
  bind,
  swipesBack,
  wrapperRef,
  pageType = "current",
  pageKey,
  activity = "current",
  scope = "page",
  location,
  initialHref,
  initialPath,
  initialPathname,
  initialParams,
  initialSearch,
  initialSearchParams,
  initialHash,
  initialPageState,
  style,
  prefix = "",
  children,
  layoutStyle = "web",
  ...props
}: ClientPathWrapperProps) => {
  const routePatch = useTransitionStore(subscribeRscRoutePatch, readRscRoutePatch);
  //? A partial commit puts another page under the layouts this render belongs to without rendering them again.
  const patched = !location && routePatch ? patchedPathInfo(routePatch.href, initialParams?.lang ?? "") : null;
  const href =
    location?.href ?? patched?.href ?? initialHref ?? (typeof window !== "undefined" ? window.location.href : "");
  const hash =
    location?.hash ?? patched?.hash ?? initialHash ?? (typeof window !== "undefined" ? window.location.hash : "");
  const pathname = location?.pathname ?? patched?.pathname ?? initialPathname ?? "/"; // ?? usePathname();
  const params = location?.params ?? initialParams ?? {}; // ?? (useParams() as unknown as Record<string, string>);
  const search =
    location?.search ??
    patched?.search ??
    initialSearch ??
    (typeof window !== "undefined" ? window.location.search : "");
  const searchParams =
    location?.searchParams ??
    (patched ? parseSearchParams(patched.search) : initialSearchParams) ??
    parseSearchParams(search);
  const lang = params.lang;
  const firstPath = pathname.split("/")[2];
  const initialRoutePath = patched?.path ?? initialPath;
  const pathRoute: PathRoute = location?.pathRoute ?? {
    path: initialRoutePath ?? `/${pathname.split("/").slice(2).join("/")}`,
    pathSegments: (initialRoutePath ?? `/${pathname.split("/").slice(2).join("/")}`).split("/").filter(Boolean),
    renderPage: { render: () => <></> },
    pageState: initialPageState ?? defaultPageState,
    renderRootLayouts: [],
    renderLayouts: [],
  };
  const csr = useCsr();
  const isPending = pageType === "pending";
  const registerFrameSlot = useCallback(
    (slot: Parameters<NonNullable<typeof csr.registerFrameSlot>>[1]) =>
      typeof csr.registerFrameSlot === "function"
        ? csr.registerFrameSlot(pathRoute.path, slot, isPending ? "pending" : "active")
        : () => undefined,
    [csr.registerFrameSlot, pathRoute.path, isPending],
  );

  const [gestureEnabled, setGestureEnabled] = useState(true);
  //? A page that became current is focused once its entrance settles; one leaving loses focus as it starts to go.
  const focused = activity === "current" && csr.phase !== "transitioning";
  const pageActivity = useMemo(() => ({ activity, focused }), [activity, focused]);
  const cssResolved = getEnv().renderMode !== "csr";
  const frameCssVars = getFrameCssVars(pathRoute.pageState, { cssResolved });
  const responsiveFrame = isResponsiveFrame(pathRoute.pageState, { cssResolved });
  const frameCssKey = JSON.stringify(frameCssVars);
  useLayoutEffect(() => {
    if (activity === "current") FrameRootVars.mirror(frameCssVars, responsiveFrame);
  }, [activity, frameCssKey, responsiveFrame]);
  const swipes = swipesBack ? swipesBack() : pathRoute.pageState.gesture;
  const bindProps = bind && pageType !== "pending" && swipes && gestureEnabled ? bind() : {};
  useEffect(() => {
    debugFrame("pathWrapper.mount", { path: pathRoute.path, pageType, href });
    return () => debugFrame("pathWrapper.unmount", { path: pathRoute.path, pageType, href });
  }, []);
  //? Every `usePage()` reads this, so a value made anew on each frame render (the keys moving, a slide) redrew every
  //? component of the page, and an async section restarted its load; it changes only with what it holds.
  const pathValue = useMemo(
    () => ({
      pageType,
      pageKey,
      location: {
        href,
        hash,
        pathname,
        params,
        searchParams,
        search,
        pathRoute,
        ...(location?.entryId ? { entryId: location.entryId } : {}),
      },
      followsRouter: !location,
      prefix,
      gestureEnabled,
      setGestureEnabled,
      registerFrameSlot,
    }),
    [
      pageType,
      pageKey,
      href,
      hash,
      pathname,
      params,
      searchParams,
      search,
      pathRoute,
      location?.entryId,
      !location,
      prefix,
      gestureEnabled,
      registerFrameSlot,
    ],
  );
  //? React draws a hidden or reappearing tree again without deferring, so a context change as a page is cached or comes
  //? back drops every inline `Load.Stream` under it to its fallback: an off-screen page keeps the value it was shown
  //? with, and gets a new one only when something its readers use changed.
  const shownValue = useRef(pathValue);
  if (activity !== "hidden" && !isSamePathValue(shownValue.current, pathValue)) shownValue.current = pathValue;
  const PathProvider = (scope === "kept" ? keptPathContext : pathContext).Provider;
  const ActivityProvider = (scope === "kept" ? keptPageActivityContext : pageActivityContext).Provider;
  return (
    <frameScopeContext.Provider value={scope}>
      <PathProvider value={shownValue.current}>
        <ActivityProvider value={pageActivity}>
          <Frame
            {...bindProps}
            {...props}
            className={cn("group/path", className)}
            ref={wrapperRef}
            style={mergedStyle(frameCssVars, bindProps.style, style)}
            data-lang={lang}
            data-basepath={prefix}
            data-firstpath={firstPath}
            data-akan-frame-responsive={responsiveFrame ? "" : undefined}
          >
            {children}
          </Frame>
        </ActivityProvider>
      </PathProvider>
    </frameScopeContext.Provider>
  );
};

interface ClientBridgeProps {
  env?: object;
  lang?: string;
  theme?: AkanTheme;
  viewport?: RouteViewport;
  prefix?: string;
  wsConnect?: boolean;
}

export const ClientBridge = ({ env, lang, theme, viewport, prefix, wsConnect }: ClientBridgeProps) => {
  // Base env is recomputed here rather than taken from the app's `env/env.client.ts`: that file is imported
  // by a server component, so its `getEnv()` would resolve to the server's own hosts and ship them to the browser.
  (globalThis as typeof globalThis & { __AKAN_CLIENT_ENV__?: ClientEnv }).__AKAN_CLIENT_ENV__ = {
    ...getEnv(),
    ...env,
  };
  const uiOperation = ShellState.use("uiOperation");
  const documentTheme = ShellState.use("theme");
  const pathname = ShellState.use("pathname");
  const params = ShellState.use("params");
  const language = (params.lang as string | undefined) ?? lang;
  const path = `/${pathname.split("/").slice(2).join("/")}`;
  useEffect(() => {
    if (uiOperation !== "sleep") return;
    setCookie("siteurl", window.location.origin);
    initAuth();
    ShellState.set({ uiOperation: "loading" });
    setTimeout(() => {
      ShellState.set({ uiOperation: "idle" });
    }, 2000);
  }, []);
  useEffect(() => followTabAccount(() => router.refresh()), []);

  useLayoutEffect(() => {
    dayjs.locale(language);
  }, [language]);

  useEffect(() => {
    if (wsConnect === false) return;
    const instance = fetch.instance as { connect: () => void; connectOnUse: () => void };
    if (wsConnect) instance.connect();
    else instance.connectOnUse();
  }, [wsConnect]);

  useLayoutEffect(() => {
    restoreDocumentTheme(theme);
  }, [theme, pathname]);

  //? The CSR artifact ships a plain viewport, and the server cannot read the theme cookie into a cacheable render.
  useLayoutEffect(() => {
    ViewportMeta.applyContent(viewport, { native: isNativeApp() });
  }, [viewport]);
  useLayoutEffect(() => {
    const apply = () => NativeThemeColor.follow(ViewportMeta.applyThemeColor(viewport, documentTheme));
    apply();
    return ViewportMeta.watchThemeColor(apply);
  }, [viewport, documentTheme]);

  //? A native shell reports the keyboard through its plugin and a CSR frame reads the visual viewport itself; an SSR
  //? page in a browser has neither, so the keyboard reaches the store and the frame from here.
  const viewportFrame = useVisualViewportFrame();
  useLayoutEffect(() => {
    if (getEnv().renderMode === "csr" || isNativeApp()) return;
    const root = document.documentElement.style;
    root.setProperty("--akan-keyboard-inset", `${viewportFrame.keyboardHeight}px`);
    root.setProperty("--akan-viewport-height", `${viewportFrame.height}px`);
    //? iOS pans the page under the keyboard instead of shrinking it, carrying the fixed top bars off the screen.
    root.setProperty("--akan-viewport-offset-top", `${viewportFrame.offsetTop}px`);
    ShellState.set({ keyboardHeight: viewportFrame.keyboardHeight });
  }, [viewportFrame]);

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) restoreDocumentTheme(theme);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [theme]);

  useEffect(() => ShellState.mount(), []);

  useEffect(() => {
    setCookie("path", path);
    Logger.info(`pathChange-finished:${path}`);
  }, [pathname]);
  return null;
};
Client.Bridge = ClientBridge;

function restoreDocumentTheme(layoutTheme: AkanTheme | undefined): void {
  // RSC cache replay and bfcache can restore a stale data-theme; the cookie is the live preference.
  const theme = getCookie("theme") ?? resolveThemePolicy(layoutTheme ?? "system");
  if (theme === null) {
    document.documentElement.removeAttribute("data-theme");
    return;
  }
  document.documentElement.setAttribute("data-theme", theme);
  ShellState.set({ theme });
}

function resolveThemePolicy(theme: AkanTheme): string | null {
  if (theme === "css") return null;
  if (theme === "system") return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  return theme;
}

interface ClientInnerProps {
  notices?: PageNotices;
}
export const ClientInner = ({ notices }: ClientInnerProps) => (
  <>
    <div key="modal-root" id="modal-root" />
    <Suspense key="messages" fallback={null}>
      <Messages notices={notices} />
    </Suspense>
  </>
);
Client.Inner = ClientInner;

interface ClientSsrBridgeProps {
  lang: string;
  prefix?: string;
  initialPageState?: PageState;
}
export const ClientSsrBridge = ({ lang, prefix = "", initialPageState }: ClientSsrBridgeProps) => {
  const applyingSyncNavigation = useRef(false);
  useEffect(() => {
    const visiblePrefix = getEnv().operationMode === "local" ? prefix : "";
    globalThis.__AKAN_GET_SYNC_ROUTE_HREF__ = (href: string) => {
      const url = new URL(href, window.location.origin);
      const pathInfo = getPathInfo(`${url.pathname}${url.search}${url.hash}`, lang, visiblePrefix);
      return `${pathInfo.path}${pathInfo.search ? `?${pathInfo.search}` : ""}${pathInfo.hash ? `#${pathInfo.hash}` : ""}`;
    };
    const navigateRscWithFallback = (
      href: string,
      routeOptions: Parameters<typeof navigateRsc>[1],
      fallback: () => void,
    ) => {
      const navigation = navigateRsc(href, routeOptions);
      if (!navigation) {
        fallback();
        return;
      }
      return navigation.catch((error: unknown) => {
        // By name, not `instanceof`: the RSC client is inlined into more than one browser bundle.
        if (error instanceof Error && error.name === "RscFetchFailed") {
          tellUnanswered();
          throw error;
        }
        if (error instanceof Error && error.name === "RscRouteNotFound") {
          // `syncHref` already moved the store to the refused page; a document navigation would land on the 404.
          syncHref(window.location.href);
          Logger.error(`No route at ${href}; the page was left where it was.`);
          throw error;
        }
        Logger.warn(`RSC navigation failed, falling back to document navigation: ${String(error)}`);
        fallback();
      });
    };
    const tellUnanswered = () => msg.error("base.error.serverUnreachable", { key: "akan-page-unanswered" });
    globalThis.__AKAN_RSC_MOVE_UNANSWERED__ = tellUnanswered;
    const syncHref = (href: string) => {
      const url = new URL(href, window.location.origin);
      const { path } = getPathInfo(`${url.pathname}${url.search}${url.hash}`, lang, visiblePrefix);
      const searchParams = parseSearchParams(url.search);
      ShellState.set({
        pathname: url.pathname,
        path,
        searchParams,
        ...(initialPageState ? { pageState: initialPageState } : {}),
      });
    };
    //? A redirect starts its navigation inside the RSC client, past `push` and `replace`: the store follows it here.
    const followPending = PendingNavigation.subscribe(() => {
      //? One that ends with its page not on screen went unanswered, and the store goes back to the page that stays.
      const { pathname, search } = new URL(PendingNavigation.target() ?? csrLocation.shownHref);
      const shown = ShellState.get();
      const sameSearch = JSON.stringify(parseSearchParams(search)) === JSON.stringify(shown.searchParams);
      if (pathname !== shown.pathname || !sameSearch) syncHref(`${pathname}${search}`);
    });
    const moves = new MoveAfterBack();
    const open = (href: string, routeOptions: Parameters<typeof navigateRsc>[1], replace: boolean) => {
      const loadDocument = () => (replace ? window.location.replace(href) : window.location.assign(href));
      if (Href.leavesOrigin(href, window.location.href)) return loadDocument();
      return moves.make(href, routeOptions, () => {
        syncHref(href);
        return navigateRscWithFallback(href, replace ? { ...routeOptions, replace } : routeOptions, loadDocument);
      });
    };
    router.init({
      type: "ssr",
      side: "client",
      lang,
      prefix,
      router: {
        push: (href, routeOptions) => open(href, routeOptions, false),
        replace: (href, routeOptions) => open(href, routeOptions, true),
        back: () => {
          const drop = PendingNavigation.entry()?.drop;
          return drop ? drop() : moves.back();
        },
        refresh: () => {
          syncHref(PendingNavigation.target() ?? window.location.href);
          void refreshRsc();
        },
        prefetch: prefetchRsc,
      },
    });
    void Device.load({ lang });
    return () => {
      followPending();
      if (globalThis.__AKAN_RSC_MOVE_UNANSWERED__ === tellUnanswered)
        globalThis.__AKAN_RSC_MOVE_UNANSWERED__ = undefined;
      if (globalThis.__AKAN_GET_SYNC_ROUTE_HREF__) globalThis.__AKAN_GET_SYNC_ROUTE_HREF__ = undefined;
    };
  }, [lang, prefix, initialPageState]);

  useEffect(() => {
    const visiblePrefix = getEnv().operationMode === "local" ? prefix : "";
    const sync = () => {
      const { pathname, search, hash } = window.location;
      const { path } = getPathInfo(`${pathname}${search}${hash}`, lang, visiblePrefix);
      const searchParams = parseSearchParams(search);
      ShellState.set({
        pathname: window.location.pathname,
        path,
        searchParams,
        ...(initialPageState ? { pageState: initialPageState } : {}),
      });
    };
    const handlePopState = () => {
      sync();
    };
    sync();
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [lang, prefix, initialPageState]);
  useEffect(() => {
    const visiblePrefix = getEnv().operationMode === "local" ? prefix : "";
    const getCurrentSyncRouteHref = () => {
      const { path, search, hash } = getPathInfo(
        `${window.location.pathname}${window.location.search}${window.location.hash}`,
        lang,
        visiblePrefix,
      );
      return `${path}${search ? `?${search}` : ""}${hash ? `#${hash}` : ""}`;
    };
    const resetSyncNavigation = () => {
      window.setTimeout(() => {
        applyingSyncNavigation.current = false;
        globalThis.__AKAN_DEV_SYNC_NAVIGATION_APPLYING__ = false;
      }, 1000);
    };
    const handleSyncNavigation = (event: Event) => {
      const { href, kind = "push" } =
        (event as CustomEvent<{ href?: string; kind?: "push" | "replace" | "back" | "pop" }>).detail ?? {};
      if (!href) return;
      const target = new URL(href, window.location.origin);
      const targetHref = `${target.pathname}${target.search}${target.hash}`;
      if (targetHref === getCurrentSyncRouteHref()) return;
      applyingSyncNavigation.current = true;
      globalThis.__AKAN_DEV_SYNC_NAVIGATION_APPLYING__ = true;
      if (kind === "replace" || kind === "back" || kind === "pop") router.replace(targetHref, { scrollToTop: false });
      else router.push(targetHref, { scrollToTop: false });
      resetSyncNavigation();
    };
    window.addEventListener("akan:sync-navigation", handleSyncNavigation);
    return () => window.removeEventListener("akan:sync-navigation", handleSyncNavigation);
  }, [lang, prefix]);
  return null;
};
