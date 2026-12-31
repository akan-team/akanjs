"use client";

import { getEnv } from "akanjs/base";
import {
  cn,
  type CsrContextType,
  type CsrStackEntry,
  debugFrame,
  Device,
  getPathInfo,
  mergePageConfigs,
  type PageActivity,
  type PageState,
  type ReactFont,
  router,
  useCsr,
  type WebAppManifest,
} from "akanjs/client";
import { st } from "akanjs/store";
import {
  Activity,
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { AgentActivity } from "use-agentic";
import { mergedStyle } from "../../client/mergedStyle";
import { CsrInstances } from "../../webkit/CsrInstances";
import { CsrKeptLayout, type KeptLayoutNode, type KeptNode } from "../../webkit/CsrKeptLayout";
import { CsrLazyRoute } from "../../webkit/CsrLazyRoute";
import { CsrPageBoundary } from "../../webkit/CsrPageBoundary";
import { CsrPageReadiness } from "../../webkit/csrPageReadiness";
import { CsrSlide } from "../../webkit/csrSlide";
import { NativeSplash } from "../../webkit/nativeSplash";
import { NativeUpdates } from "../../webkit/nativeUpdates";
import { RenderLayer } from "../../webkit/RenderLayer";
import { animated } from "../animated";

import { FontFace } from "../FontFace";
import { frameSlotStyles } from "../Layout/frameSlot";
import { LoadingMark } from "../Load/LoadingMark";
import LoadPage from "../Load/Page";
import { pageLeavingContext } from "../pageLeavingContext";
import { Client, ClientPathWrapper } from "./Client";
import { getFrameCssVars, ManifestLink, type ProviderProps } from "./Common";

export const CSR = ({ children }: { children: ReactNode }) => {
  return <div></div>;
};

export type CSRProviderProps = ProviderProps & {
  fonts: ReactFont[];
};

const CSRProvider = ({
  className,
  appName,
  params,
  head,
  manifest,
  env,
  theme,
  viewport,
  prefix,
  children,
  fonts,
  layoutStyle = "web",
  reconnect = getEnv().operationMode === "local",
  wsConnect,
  notices,
  of,
}: CSRProviderProps) => {
  return (
    <LoadPage
      of={of}
      loader={async () => {
        const { lang } = params;
        return { lang } as const;
      }}
      render={({ lang }) => (
        <>
          <Client.Wrapper theme={theme} lang={lang} reconnect={reconnect}>
            <CSRWrapper
              className={className}
              appName={appName}
              lang={lang}
              head={head}
              manifest={manifest}
              fonts={fonts}
              prefix={prefix}
              layoutStyle={layoutStyle}
            >
              {children}
            </CSRWrapper>
          </Client.Wrapper>
          <Client.Inner notices={notices} />
          <CSRInner />
          <Client.Bridge
            lang={lang}
            env={env}
            theme={theme}
            viewport={viewport}
            prefix={prefix}
            //? The overlay hears of a restart only through a socket drop, so with it on the socket opens at load.
            wsConnect={wsConnect ?? ((reconnect && process.env.AKAN_PUBLIC_ENV === "local") || undefined)}
          />
          <CSRBridge lang={lang} prefix={prefix} />
        </>
      )}
    />
  );
};
CSR.Provider = CSRProvider;

//? A navbar riding its page carries its own fill, since the layer holds the taller of two bars while they move; the
//? layer stays clear, lets a tap through outside the bar on screen, and does not cut a bar that rides a sheet down.
const chromeClassNamesOf = ({ overlay, navbarMotion }: Partial<PageState> = {}) => ({
  topSafeArea: cn(
    "akan-frame-chrome fixed inset-x-0 top-0 max-w-screen bg-background",
    overlay?.top && "pointer-events-none",
  ),
  topInset: cn(
    "akan-frame-chrome fixed inset-x-0 isolate max-w-screen overflow-hidden bg-background",
    (overlay?.top || navbarMotion === "page") && "bg-transparent",
    navbarMotion === "page" && "pointer-events-none overflow-visible",
  ),
  bottomSafeArea: cn(
    "akan-frame-chrome fixed inset-x-0 max-w-screen bg-background",
    overlay?.bottom && "pointer-events-none",
  ),
});

interface CSRWrapperProps {
  className?: string;
  appName: string;
  lang: "en" | "ko" | (string & {});
  head?: ReactNode;
  manifest?: WebAppManifest;
  fonts?: ReactFont[];
  children: ReactNode;
  prefix?: string;
  layoutStyle?: "mobile" | "web";
}
const CSRWrapper = ({
  children,
  lang,
  head,
  manifest,
  fonts = [],
  appName,
  className,
  prefix,
  layoutStyle = "web",
}: CSRWrapperProps) => {
  const {
    frameRootRef,
    topSafeAreaRef,
    bottomSafeAreaRef,
    frameLayout,
    topInset,
    topLeftAction,
    bottomInset,
    topSafeArea,
    bottomSafeArea,
    pathRoutes,
    stackEntries,
  } = useCsr();
  const csrLoaded = st.use.csrLoaded({ agent: false });
  const { router: reactRouter, history, location } = useCsr();
  const chrome = chromeClassNamesOf(location?.pathRoute?.pageState);
  useEffect(() => {
    debugFrame("csrWrapper.mount", { appName, layoutStyle, pathCount: pathRoutes.length });
    if (layoutStyle === "mobile") {
      document.documentElement.classList.add("akan-mobile-document");
      document.body.classList.add("akan-mobile-document");
    }
    //? Every mount, not the first: a view's reload mounts a new tree, and a router left on the old one moves nothing.
    router.init({
      type: "csr",
      lang,
      prefix,
      router: { ...reactRouter, canGoBack: () => history.current.idx > 0 },
      routeManifest: {
        routes: pathRoutes.map((pathRoute) => pathRoute.path),
        stackOn: Object.fromEntries(
          pathRoutes.flatMap(({ path, pageConfigChain }) => {
            const { stackOn } = mergePageConfigs(pageConfigChain);
            return stackOn ? [[path, stackOn]] : [];
          }),
        ),
      },
      indexPath: window.__AKAN_MOBILE_TARGET__?.indexPath,
    });
    globalThis.__AKAN_NOT_FOUND_VIEW__ = () => !!history.current.locations[history.current.idx]?.pathRoute.notFound;
    st.do.setCsrLoaded(true);
    const onVisibilityChange = () => debugFrame("document.visibility", { visibilityState: document.visibilityState });
    const onPageHide = (event: PageTransitionEvent) => debugFrame("window.pagehide", { persisted: event.persisted });
    const onPageShow = (event: PageTransitionEvent) => debugFrame("window.pageshow", { persisted: event.persisted });
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      debugFrame("csrWrapper.unmount", { appName, layoutStyle });
      if (layoutStyle === "mobile") {
        document.documentElement.classList.remove("akan-mobile-document");
        document.body.classList.remove("akan-mobile-document");
      }
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  const { keyboard, keyboardAccessory } = frameLayout;
  return (
    <>
      {fonts.map((font, idx) => (
        <FontFace key={idx} font={font} />
      ))}
      <ManifestLink manifest={manifest} />
      <CSRFrameRoot
        id="frameRoot"
        className={cn(
          className,
          "akan-csr-frame h-screen w-full overflow-hidden",
          layoutStyle === "mobile" && "fixed inset-0",
          layoutStyle === "mobile" && "akan-mobile-frame",
          layoutStyle === "mobile" && "bg-muted",
        )}
        rootRef={frameRootRef}
      >
        <PageLayerRoot />
        {CsrInstances.turn ? <LoadingMark /> : null}
        {csrLoaded
          ? CsrKeptLayout.nodesOf(stackEntries).map((node) => (
              <CSRPageContainer key={node.key} node={node} prefix={prefix} layoutStyle={layoutStyle} />
            ))
          : null}
        <TopChromeLayer
          id="topSafeArea"
          className={chrome.topSafeArea}
          layerRef={topSafeAreaRef}
          style={topSafeArea?.containerStyle}
        />
        <TopChromeLayer id="topInsetContainer" className={chrome.topInset} style={topInset?.containerStyle}>
          <CSRFrameSlotTargets slot="topInset" />
        </TopChromeLayer>
        <TopChromeLayer
          id="topLeftActionContainer"
          className={cn("akan-frame-chrome pointer-events-none fixed top-0 isolate flex items-center justify-center")}
          style={topLeftAction?.containerStyle}
        >
          <CSRFrameSlotTargets slot="topLeftAction" />
        </TopChromeLayer>
        <BottomChromeLayer
          id="bottomInsetContainer"
          className={cn("akan-frame-chrome fixed inset-x-0 isolate max-w-screen overflow-hidden")}
          style={bottomInset?.containerStyle}
        >
          <CSRFrameSlotTargets slot="bottomInset" />
        </BottomChromeLayer>
        <KeyboardLayer
          id="keyboardInsetContainer"
          className={cn(
            "akan-frame-chrome fixed inset-x-0 isolate max-w-screen overflow-hidden",
            !keyboard.sticky && "hidden",
          )}
          style={mergedStyle(
            !keyboard.visible && bottomInset?.containerStyle,
            keyboard.visible && { top: keyboardAccessory.top, height: keyboardAccessory.height },
          )}
          animationDuration={keyboard.animationDuration}
          animationEasing={keyboard.animationEasing}
        >
          <CSRFrameSlotTargets slot="keyboardInset" />
        </KeyboardLayer>
        <BottomChromeLayer
          id="bottomSafeArea"
          className={chrome.bottomSafeArea}
          layerRef={bottomSafeAreaRef}
          style={bottomSafeArea?.containerStyle}
        />
      </CSRFrameRoot>
      <div id="csr-provider-children" className="hidden">
        {children}
      </div>
    </>
  );
};

CSR.Wrapper = CSRWrapper;

interface CSRFrameRootProps {
  id: string;
  className?: string;
  rootRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}
const CSRFrameRoot = ({ id, className, rootRef, children }: CSRFrameRootProps) => (
  <div id={id} className={className} ref={rootRef}>
    {children}
  </div>
);

const PageLayerRoot = () => <div id="pageContainers" className="isolate" />;

interface FrameLayerProps {
  id: string;
  className?: string;
  style?: ComponentProps<typeof animated.div>["style"];
  layerRef?: RefObject<HTMLDivElement | null>;
  children?: ReactNode;
}
const TopChromeLayer = ({ id, className, style, layerRef, children }: FrameLayerProps) => (
  <animated.div id={id} className={className} ref={layerRef} style={style}>
    {children}
  </animated.div>
);
const BottomChromeLayer = ({ id, className, style, layerRef, children }: FrameLayerProps) => (
  <animated.div id={id} className={className} ref={layerRef} style={style}>
    {children}
  </animated.div>
);
const KeyboardLayer = ({
  id,
  className,
  style,
  animationDuration,
  animationEasing,
  children,
}: FrameLayerProps & { animationDuration?: number; animationEasing?: string }) => (
  <animated.div
    id={id}
    className={className}
    style={mergedStyle(style, {
      transition: `top ${animationDuration ?? 420}ms ${animationEasing ?? "cubic-bezier(0.16, 1, 0.3, 1)"}, height ${
        animationDuration ?? 420
      }ms ${animationEasing ?? "cubic-bezier(0.16, 1, 0.3, 1)"}`,
      willChange: "top, height",
    })}
  >
    {children}
  </animated.div>
);

type FrameSlotTarget = "topInset" | "topLeftAction" | "bottomInset" | "keyboardInset";

const CSRFrameSlotTargets = ({ slot }: { slot: FrameSlotTarget }) => {
  const { stackEntries, topInset, topLeftAction, bottomInset, location: shownLocation } = useCsr();
  //? The layer is clear while the page on screen rides, so a crossfading bar under it draws its own fill as well.
  const isLayerClear = shownLocation?.pathRoute?.pageState?.navbarMotion === "page";
  //? A layout that keeps portals its bar once for its pages, into a target of its own that stands as its lead page does.
  const kept = CsrKeptLayout.keptOf(stackEntries).map(({ key, lead }) => ({ ...lead, key }));
  return (
    <>
      {[...stackEntries, ...kept].map(({ key, location, pageType, zIndex }) => {
        const slotInset = slot === "topInset" ? topInset : slot === "topLeftAction" ? topLeftAction : bottomInset;
        const id = `${slot}Content-${key}`;
        const { topInset: topHeight, bottomInset: bottomHeight, navbarMotion, overlay } = location.pathRoute.pageState;
        const collapsed = slot !== "keyboardInset" && (slot === "bottomInset" ? bottomHeight : topHeight) <= 0;
        const hidden = pageType !== "current" || collapsed;
        const ownBar = (navbarMotion === "page" || isLayerClear) && (slot === "topInset" || slot === "topLeftAction");
        return (
          <animated.div
            key={id}
            id={id}
            data-page-type={pageType}
            inert={hidden}
            aria-hidden={hidden ? true : undefined}
            className={cn(
              slot === "topInset" && "absolute inset-s-0 top-0 isolate size-full",
              slot === "topLeftAction" && "absolute inset-s-0 isolate flex h-full items-center justify-center",
              slot === "topLeftAction" && pageType === "current" && "pointer-events-auto",
              (slot === "bottomInset" || slot === "keyboardInset") && "absolute inset-x-0 bottom-0 isolate h-full",
              pageType === "cached" && "hidden",
              ((slot === "topInset" && pageType !== "current") ||
                (slot === "topLeftAction" && pageType !== "current") ||
                (pageType === "prev" && (slot === "bottomInset" || slot === "keyboardInset"))) &&
                "pointer-events-none",
              pageType === "pending" && "pointer-events-none absolute opacity-0",
              ownBar && slot === "topInset" && !overlay?.top && "bg-background",
              ownBar && pageType === "current" && "pointer-events-auto",
            )}
            style={mergedStyle(
              getFrameCssVars(location.pathRoute.pageState, { cssResolved: false }),
              slot !== "keyboardInset" && { visibility: frameSlotStyles[slot].visibility },
              ownBar && { top: 0, height: topHeight },
              pageType === "current" && slotInset?.contentStyle,
              pageType === "prev" && slotInset?.prevContentStyle,
              pageType === "pending" ? { opacity: 0, zIndex: -1 } : { zIndex },
            )}
          />
        );
      })}
    </>
  );
};

const CSRInner = () => {
  return null;
};
CSR.Inner = CSRInner;

interface CSRBridgeProps {
  lang: string;
  prefix?: string;
}
const CSRBridge = ({ lang, prefix = "" }: CSRBridgeProps) => {
  const { location, pageContentRef } = useCsr();
  useEffect(() => {
    const { path, pathname } = getPathInfo(location.pathname, lang, prefix, "always");
    st.set({
      params: location.params as unknown as { [key: string]: string },
      searchParams: location.searchParams as unknown as { [key: string]: string | string[] },
      pageState: location.pathRoute.pageState,
      pathname,
      path,
    });
  }, [location]);
  useEffect(() => {
    const device = Device.getDevice();
    device.listenKeyboardChanged(st.do.setKeyboardHeight);
    device.setPageContentRef(pageContentRef);
    return () => {
      device.unlistenKeyboardChanged();
    };
  }, []);
  return null;
};
CSR.Bridge = CSRBridge;

//? A page nobody sees keeps its state and DOM but not its effects: a cached page, the page a transition-less switch
//? left once it settled, and the page under the current one while the app is in the background. Otherwise the page
//? under an animated transition stays live, since a swipe back shows it. The next transition-less switch drawing
//? its page ahead is no such transition: woken for that wait, the page under would run every effect it has again.
const activityOf = (csr: CsrContextType, { pageType }: CsrStackEntry): PageActivity => {
  const isLeftInPlace =
    pageType === "prev" &&
    CsrSlide.motionOf(csr.location) === "none" &&
    (csr.phase === "idle" || (!!csr.pendingLocation && CsrSlide.comesInPlace(csr.pendingLocation)));
  return pageType === "cached" || (pageType === "prev" && csr.isBackgrounded) || isLeftInPlace ? "hidden" : pageType;
};

//? A page drawn ahead reports that it is drawn from an effect, which a layout that is hidden around it would hold back.
const activityOfNode = (csr: CsrContextType, node: KeptNode): PageActivity => {
  const activity = activityOf(csr, node.lead);
  const isDrawnAhead = node.kind === "kept" && node.entries.some(({ pageType }) => pageType === "pending");
  return activity === "hidden" && isDrawnAhead ? "prev" : activity;
};

const rendersOf = ({ renderLayouts, renderPage }: CsrStackEntry["location"]["pathRoute"]) => [
  ...renderLayouts,
  renderPage,
];

interface CSRPageContainerProps {
  node: KeptNode;
  prefix?: string;
  layoutStyle?: "mobile" | "web";
}
const CSRPageContainer = ({ node, prefix, layoutStyle }: CSRPageContainerProps) => {
  const csr = useCsr();
  const {
    page: currentPage,
    pageContentRef: currentPageContentRef,
    pageClassName: currentPageClassName,
    pageBind: currentPageBind,
    prevPage,
    prevPageContentRef,
  } = csr;
  const { key, lead } = node;
  const { location, pageType, zIndex } = lead;
  const { pathRoute } = location;
  const renders = useMemo(() => rendersOf(pathRoute), [pathRoute.renderLayouts, pathRoute.renderPage]);
  useEffect(
    () =>
      pageType === "current"
        ? NativeUpdates.confirm({
            load: () => CsrLazyRoute.loaded(pathRoute),
            isShown: () => CsrPageReadiness.isSettled(location),
          })
        : undefined,
    [pageType, location.entryId, pathRoute],
  );
  useEffect(
    () => (pageType === "current" ? NativeSplash.hideOnceDrawn(location) : undefined),
    [pageType, location.entryId],
  );
  //? The root renders in the same commit as the first page, so a tree mounted afresh finds it only after committing.
  const [pageContainers, setPageContainers] = useState(() => document.getElementById("pageContainers"));
  useLayoutEffect(() => {
    if (!pageContainers) setPageContainers(document.getElementById("pageContainers"));
  }, [pageContainers]);
  if (!pageContainers) return null;
  const { page, pageContentRef, pageClassName, pageBind } =
    pageType === "current"
      ? {
          page: currentPage,
          pageContentRef: currentPageContentRef,
          pageClassName: currentPageClassName,
          pageBind: currentPageBind,
        }
      : pageType === "prev"
        ? { page: prevPage, pageContentRef: prevPageContentRef, pageClassName: "", pageBind: () => ({}) }
        : { page: null, pageContentRef: null, pageClassName: "", pageBind: () => ({}) };
  const activity = activityOfNode(csr, node);
  return (
    <Activity mode={activity === "hidden" ? "hidden" : "visible"}>
      {createPortal(
        <animated.div
          id={`pageContainer-${key}`}
          data-path={pathRoute.path}
          data-page-type={pageType}
          inert={pageType !== "current"}
          aria-hidden={pageType === "current" ? undefined : true}
          style={mergedStyle(
            page?.containerStyle,
            pageType === "pending"
              ? { opacity: 0, pointerEvents: "none", transform: "translate3d(100vw, 0, 0)", zIndex: -1 }
              : { zIndex },
          )}
          className={cn(
            "absolute inset-s-0 top-0 isolate w-screen",
            pageType !== "current" && "absolute",
            pageType === "cached" && "hidden",
            (pageType === "prev" || pageType === "pending") && "pointer-events-none",
          )}
        >
          <ClientPathWrapper
            id="pageContent"
            frame={animated.div}
            wrapperRef={pageContentRef}
            bind={pageBind}
            swipesBack={() => CsrSlide.swipesBack(location)}
            className={cn(
              "akan-page-content relative isolate w-full overflow-x-hidden bg-background shadow-inner",
              pageType === "current" && "relative isolate overflow-x-hidden bg-background shadow-inner",
              (pageType === "prev" || pageType === "pending") &&
                "pointer-events-none isolate h-screen w-screen overflow-hidden",
              CsrSlide.swipesBack(location) && pageClassName,
            )}
            style={page?.contentStyle}
            pageType={pageType}
            pageKey={key}
            activity={activity}
            scope={node.kind === "kept" ? "kept" : "page"}
            location={location}
            prefix={prefix}
          >
            <AgentActivity active={activity === "current"}>
              <CsrPageBoundary location={location} isWanted={activity === "current" || activity === "pending"}>
                <pageLeavingContext.Provider value={pageType === "prev" && csr.phase === "transitioning"}>
                  <RenderLayer
                    renders={renders}
                    index={0}
                    params={location.params}
                    searchParams={location.searchParams}
                    isAhead={lead.isAhead}
                    {...(node.kind === "kept"
                      ? { until: node.until, leaf: <KeptOutlet node={node} prefix={prefix} /> }
                      : {})}
                  />
                </pageLeavingContext.Provider>
              </CsrPageBoundary>
            </AgentActivity>
          </ClientPathWrapper>
        </animated.div>,
        pageContainers,
      )}
    </Activity>
  );
};

const KeptOutlet = ({ node, prefix }: { node: KeptLayoutNode; prefix?: string }) => (
  <>
    {CsrKeptLayout.nodesOf(node.entries, node.until).map((under) => (
      <KeptPage key={under.key} node={under} isLead={under.lead === node.lead} prefix={prefix} />
    ))}
  </>
);

interface KeptPageProps {
  node: KeptNode;
  isLead: boolean;
  prefix?: string;
}
const KeptPage = ({ node, isLead, prefix }: KeptPageProps) => {
  const csr = useCsr();
  const { location, pageType, key, isAhead } = node.lead;
  const { pathRoute } = location;
  const renders = useMemo(() => rendersOf(pathRoute), [pathRoute.renderLayouts, pathRoute.renderPage]);
  const activity = activityOfNode(csr, node);
  return (
    <Activity mode={activity === "hidden" ? "hidden" : "visible"}>
      <ClientPathWrapper
        //? The page its layout stands for takes no box, so it sits in the layout as a page drawn under its own would.
        //? One drawn ahead, or still live under it, has a box off the flow to load and measure in.
        className={isLead ? "contents" : "pointer-events-none invisible fixed inset-0 overflow-hidden"}
        data-akan-kept-page={pageType}
        inert={!isLead}
        aria-hidden={isLead ? undefined : true}
        pageType={pageType}
        pageKey={node.kind === "kept" ? node.key : key}
        activity={activity}
        scope={node.kind === "kept" ? "kept" : "page"}
        location={location}
        prefix={prefix}
      >
        <AgentActivity active={activity === "current"}>
          <RenderLayer
            renders={renders}
            index={node.from}
            params={location.params}
            searchParams={location.searchParams}
            isAhead={isAhead}
            {...(node.kind === "kept" ? { until: node.until, leaf: <KeptOutlet node={node} prefix={prefix} /> } : {})}
          />
        </AgentActivity>
      </ClientPathWrapper>
    </Activity>
  );
};

export default CSRProvider;
