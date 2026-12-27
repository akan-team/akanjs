import { getEnv } from "akanjs/base";
import {
  cn,
  defaultPageState,
  getPathInfo,
  type PageState,
  type ReactFont,
  router,
  Translator,
  usePage,
} from "akanjs/client";
import {
  getRequestFrameState,
  getRequestRenderSearch,
  getRequestSplitFontSrcs,
  setRequestTheme,
  untrackedRequest,
} from "akanjs/fetch";
import { Children, type CSSProperties, Fragment, type ReactNode, Suspense } from "react";
import { FontCss } from "../fontCss";
import { frameSlotContainerClassNames, frameSlotContentClassNames, frameSlotStyles } from "../Layout/frameSlot";
import LoadPage from "../Load/Page";
import { ClientBridge, ClientInner, ClientPathWrapper, ClientSsrBridge, ClientWrapper } from "./Client";
import { getFrameCssVars, isResponsiveFrame, type ProviderProps } from "./Common";

export type SSRProviderProps = ProviderProps & {
  fonts?: ReactFont[];
};

const SSRProvider = ({
  className,
  appName,
  params,
  head,
  env,
  children,
  theme = "css",
  viewport,
  prefix,
  fonts,
  layoutStyle = "web",
  reconnect = getEnv().operationMode === "local",
  wsConnect,
  notices,
  allDictionary,
  of,
}: SSRProviderProps) => {
  setRequestTheme(theme);
  Translator.markHydrated();

  // Resolved like `l()` does, not via `params.lang`, which is set only when the matched pattern has `:lang`.
  const { lang: activeLocale, path: activePath } = usePage();

  // Every locale, fresh, on the server (never shipped): no stale keys after a dictionary edit.
  if (allDictionary) for (const [lng, dict] of Object.entries(allDictionary)) Translator.replace(lng, dict);

  const pageState = getRequestFrameState<PageState>() ?? defaultPageState;

  return (
    <LoadPage
      of={of}
      loader={async () => {
        if (!router.isInitialized) router.init({ type: "ssr", side: "server", lang: activeLocale, prefix });
        return { lang: activeLocale, path: activePath } as const;
      }}
      render={({ lang, path }) => (
        <SSRWrapper
          className={className}
          appName={appName}
          lang={lang}
          path={path}
          head={head}
          fonts={fonts}
          prefix={prefix}
          layoutStyle={layoutStyle}
          pageState={pageState}
        >
          <ClientWrapper theme={theme} lang={lang} path={path} reconnect={reconnect} serverLocale>
            <Fragment key="children">{Children.toArray(children)}</Fragment>
            {/* In no boundary: React could hydrate that after the page, which may have filled #modal-root by then. */}
            <ClientInner key="client-inner" notices={notices} />
            <Suspense key="client-bridge" fallback={null}>
              <ClientBridge
                key="bridge"
                env={env}
                theme={theme}
                viewport={viewport}
                prefix={prefix}
                //? The overlay hears of a restart only through a socket drop, so with it on the socket opens at load.
                wsConnect={wsConnect ?? ((reconnect && process.env.AKAN_PUBLIC_ENV === "local") || undefined)}
              />
              <ClientSsrBridge key="ssr-bridge" lang={lang} prefix={prefix} initialPageState={pageState} />
            </Suspense>
          </ClientWrapper>
        </SSRWrapper>
      )}
    />
  );
};

const ServerFontFace = ({ fonts }: { fonts: ReactFont[] }) => {
  const css = FontCss.getRuntimeCss(fonts);
  const preloads = FontCss.getPreloads(fonts, getRequestSplitFontSrcs());
  if (!css && preloads.length === 0) return null;
  return (
    <>
      {preloads.map((preload) => (
        <link key={preload.href} rel="preload" href={preload.href} as="font" type={preload.type} crossOrigin="" />
      ))}
      {css ? (
        // eslint-disable-next-line react/no-danger -- injecting @font-face CSS
        <style data-akan-fonts dangerouslySetInnerHTML={{ __html: css }} />
      ) : null}
    </>
  );
};

interface SSRWrapperProps {
  className?: string;
  appName: string;
  lang: "en" | "ko" | (string & {});
  path: string;
  head?: ReactNode;
  fonts?: ReactFont[];
  children: ReactNode;
  prefix?: string;
  layoutStyle?: "mobile" | "web";
  pageState?: PageState;
}

const SSRWrapper = ({
  children,
  head,
  fonts = [],
  className,
  lang,
  path,
  prefix,
  layoutStyle = "web",
  pageState = defaultPageState,
}: SSRWrapperProps) => {
  //? `path` is the locale proxy's x-path, which drops the query, so the page's location takes the request's own.
  const requestSearch = path.includes("?")
    ? ""
    : (getRequestRenderSearch() ?? new URL(untrackedRequest()?.url ?? "http://localhost").search);
  const { href, pathname, search, hash } = getPathInfo(`${path}${requestSearch}`, lang, prefix ?? "");
  const frameCssVars = getFrameCssVars(pageState, { cssResolved: true });
  const pageContentStyle: CSSProperties = {
    paddingTop: "var(--akan-page-padding-top)",
    paddingBottom: "var(--akan-page-padding-bottom)",
  };
  const topSafeAreaStyle: CSSProperties = {
    top: "var(--akan-viewport-offset-top, 0px)",
    height: "var(--akan-top-safe-area)",
    backgroundColor: pageState.topSafeAreaColor,
  };
  const bottomSafeAreaStyle: CSSProperties = {
    bottom: 0,
    height: "var(--akan-bottom-safe-area)",
    backgroundColor: pageState.bottomSafeAreaColor,
    //? It extends the bottom chrome's colour to the screen's edge; with none, a page's own bottom bar paints that strip.
    ...(pageState.bottomSafeAreaColor === defaultPageState.bottomSafeAreaColor
      ? { visibility: "var(--akan-bottom-inset-visibility, visible)" as CSSProperties["visibility"] }
      : {}),
  };

  return (
    <>
      <ServerFontFace key="fonts" fonts={fonts} />
      {head ? <Fragment key="head">{head}</Fragment> : null}
      <div
        key="frame-root"
        id="frameRoot"
        className={className}
        style={frameCssVars}
        data-akan-frame-responsive={isResponsiveFrame(pageState, { cssResolved: true }) ? "" : undefined}
      >
        <ClientPathWrapper
          layoutStyle={layoutStyle}
          prefix={prefix}
          initialHref={href}
          initialPath={path}
          initialPathname={pathname}
          initialParams={{ lang }}
          initialSearch={search}
          initialHash={hash}
          initialPageState={pageState}
        >
          <div
            key="top-safe-area"
            id="topSafeArea"
            className={cn("fixed inset-x-0 top-0 bg-background", pageState.overlay?.top && "pointer-events-none")}
            style={topSafeAreaStyle}
          />
          <div key="page-containers" id="pageContainers" className={cn("isolate")}>
            <div id="pageContainer">
              <div
                id="pageContent"
                style={pageContentStyle}
                className={cn(
                  "relative isolate",
                  layoutStyle === "web" && "w-full",
                  layoutStyle === "mobile" && "left-1/2 h-screen w-full max-w-[600px] -translate-x-1/2",
                )}
              >
                {Children.toArray(children)}
              </div>
            </div>
          </div>
          <div
            key="top-inset"
            id="topInsetContainer"
            className={cn(
              frameSlotContainerClassNames.topInset,
              layoutStyle === "mobile" && "left-1/2 w-full max-w-[600px] -translate-x-1/2",
              layoutStyle === "web" && "w-full",
              pageState.overlay?.top && "bg-transparent",
            )}
            style={frameSlotStyles.topInset}
          >
            <div id="topInsetContent" className={frameSlotContentClassNames.topInset} />
          </div>
          <div
            key="top-left-action"
            id="topLeftActionContainer"
            className={cn(
              frameSlotContainerClassNames.topLeftAction,
              layoutStyle === "mobile" && "inset-s-[max(0px,calc(50%_-_300px))]",
            )}
            style={frameSlotStyles.topLeftAction}
          >
            <div id="topLeftActionContent" className={frameSlotContentClassNames.topLeftAction} />
          </div>
          <div
            key="bottom-inset"
            id="bottomInsetContainer"
            className={cn(
              frameSlotContainerClassNames.bottomInset,
              layoutStyle === "mobile" && "left-1/2 w-full max-w-[600px] -translate-x-1/2",
              layoutStyle === "web" && "w-full",
            )}
            style={frameSlotStyles.bottomInset}
          >
            <div id="bottomInsetContent" className={frameSlotContentClassNames.bottomInset} />
          </div>
          <div
            key="keyboard-inset"
            id="keyboardInsetContainer"
            className={cn(
              frameSlotContainerClassNames.keyboardInset,
              layoutStyle === "mobile" && "left-1/2 w-full max-w-[600px] -translate-x-1/2",
              layoutStyle === "web" && "w-full",
            )}
            style={frameSlotStyles.keyboardInset}
          >
            <div id="keyboardInsetContent" className={frameSlotContentClassNames.keyboardInset} />
          </div>
          <div
            key="bottom-safe-area"
            id="bottomSafeArea"
            className={cn("fixed inset-x-0 bg-background", pageState.overlay?.bottom && "pointer-events-none")}
            style={bottomSafeAreaStyle}
          />
        </ClientPathWrapper>
      </div>
    </>
  );
};

//? In one expression a bundler may drop: a property set afterwards would keep all of it in a phone app's bundle.
export const SSR = /* @__PURE__ */ Object.assign(() => null, { Provider: SSRProvider, Wrapper: SSRWrapper });

export default SSRProvider;
