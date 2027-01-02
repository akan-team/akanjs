"use client";
import { dayjs } from "akanjs/base";
import { csrContext, csrLocation, Device, getStoredAuthToken, Href, initAuth, router } from "akanjs/client";
import { Logger, parseAkanI18nEnv, parseBasePaths, parseSearchParams } from "akanjs/common";
import { st } from "akanjs/store";
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import * as ReactDOM from "react-dom/client";
import { followTabAccount } from "../client/cookie";
import { DictionaryAsset } from "../client/dictionaryAsset";
import { FrozenWork } from "../client/frozenWork";
import { quietAnswered } from "../common/answeredFailure";
import { EarlyReadsSlot } from "../fetch/client/earlyReads";
import { CsrDictionary } from "./CsrDictionary";
import { CsrHead } from "./CsrHead";
import { CsrPageErrors } from "./CsrPageErrors";
import { type CsrRouteContext, CsrRouteTable } from "./CsrRouteTable";
import { CsrStack } from "./CsrStack";
import { NativeAccount } from "./nativeAccount";
import { NativeSplash } from "./nativeSplash";
import { RenderFailure } from "./RenderFailure";
import { RenderLayer } from "./RenderLayer";
import { useCsrValues } from "./useCsrValues";
import { WebkitError } from "./webkitError";

//* Set by the devkit's NativeApp.startPath.
const deviceLangParam = "akanMobileLang";

export interface BootCsrOptions {
  /** Each locale's dictionary file, from a build that left the texts out of the bundle. */
  dictionaries?: Record<string, string>;
  /** Set by a build whose page sends the last start's reads before this bundle runs (`BootReads`). */
  bootReads?: boolean;
}

/** Boots the app into `#root`. A start that fails says so there, with a way to try again, and still rejects. */
export const bootCsr = async (context: CsrRouteContext, { dictionaries, bootReads }: BootCsrOptions = {}) => {
  try {
    await boot(context, { dictionaries, bootReads });
  } catch (error) {
    const el = document.getElementById("root");
    if (el) ReactDOM.createRoot(el).render(<RenderFailure error={error} onRetry={() => csrLocation.reload()} />);
    NativeSplash.hide();
    throw error;
  } finally {
    EarlyReadsSlot.get()?.booted();
  }
};

const boot = async (context: CsrRouteContext, { dictionaries, bootReads }: BootCsrOptions) => {
  quietAnswered();
  FrozenWork.watch();
  CsrPageErrors.listen();
  const i18n = parseAkanI18nEnv();
  window.document.body.style.overflow = "hidden";
  //? A page scrolls in its own box: on the way back a browser would only take that box to the address's `#section` again.
  window.history.scrollRestoration = "manual";
  initializeMobileTargetFromSearch();
  if (csrLocation.pathname === "/404") return;

  const mobileTarget = window.__AKAN_MOBILE_TARGET__;
  //? A dev build opens on the default locale only because the dev server answers its CSR shell under one. Taking that
  //? segment and the marker off first lets Device pick the device's language, as for a release bundle, and a reload
  //? then keeps the language the page is on.
  const isPathLangPlaceholder =
    !!mobileTarget && new URLSearchParams(window.location.search).get(deviceLangParam) === "device";
  const shown = (href: string) => window.history.replaceState(window.history.state, "", csrLocation.shown(href));
  const at = () => ({ pathname: csrLocation.pathname, search: window.location.search, hash: window.location.hash });
  if (isPathLangPlaceholder) shown(onLang(at(), null, i18n.locales));
  const [device, jwt] = await Promise.all([Device.load({ supportLanguages: i18n.locales }), getStoredAuthToken()]);
  // A native shell opens its bundle at `/`, but every route sits under `/:lang`; a reload would parse the bundle twice.
  const isAppStart = !!mobileTarget && csrLocation.pathname === "/";
  if (isAppStart) shown(mobileHomeHref(device.lang, mobileTarget, at()));
  else if (isPathLangPlaceholder) shown(onLang(at(), device.lang, i18n.locales));
  const pathname = csrLocation.pathname;
  if (!mobileTarget && !pathname.startsWith(`/${device.lang}`))
    csrLocation.relocate(`/${device.lang}${pathname}${window.location.search}${window.location.hash}`);

  CsrDictionary.install(dictionaries ?? {}, () => router.refresh());
  const texts = CsrDictionary.pending(device.lang);

  //? With nothing stored, a web CSR page still adopts a session cookie an SSR page on its origin wrote at sign-in.
  initAuth(jwt ? { jwt } : {});
  NativeAccount.listen();
  followTabAccount(() => router.refresh());
  //? After the auth, which says whose stack it may be; a launch link still lays its own stack once the page is up.
  if (isAppStart) CsrStack.resume(device.lang);
  //? Through the slot the page's first script filled: `BootReads` rides in that script alone.
  if (bootReads)
    EarlyReadsSlot.get()?.record({
      storageKey: EarlyReadsSlot.storageKeyOf(process.env.AKAN_PUBLIC_APP_NAME ?? ""),
      jwt: jwt ?? null,
    });
  Logger.verbose(`Set default language: ${device.lang}`);
  document.documentElement.lang = device.lang;

  const basePaths = process.env.AKAN_PUBLIC_BASE_PATHS ? parseBasePaths(process.env.AKAN_PUBLIC_BASE_PATHS) : null;
  const currentBasePath = basePaths ? pathname.split("/")[2] : undefined;
  if (currentBasePath && basePaths && !basePaths.includes(currentBasePath))
    throw new WebkitError("invalidPath", `Invalid path: ${pathname}`);

  const [table] = await Promise.all([CsrRouteTable.boot(context, { device, basePaths, currentBasePath }), texts]);
  const RouterProvider = () => {
    const { pathRoutes, routeGuide } = useSyncExternalStore(table.subscribe, table.snapshot);
    const csrValues = useCsrValues(routeGuide, pathRoutes);
    const { location } = csrValues;
    const lang = location.params.lang;
    //? In render, not an effect: the pages below format their dates as they draw, before any effect runs.
    if (lang && dayjs.locale() !== lang) dayjs.locale(lang);
    CsrPageErrors.routeId = location.pathRoute.path;
    //? A layout effect, so a page's own effect that reads it already sees the page's locale.
    useLayoutEffect(() => {
      if (lang) document.documentElement.lang = lang;
    }, [lang]);
    //? `router.setLang` waits for a locale's file; a link or a history entry in another locale does not, and a file
    //? that failed is asked for again here. The pages drawn with keys are run again once the texts are in.
    useEffect(() => {
      if (!CsrDictionary.holds(lang)) void CsrDictionary.pending(lang)?.then((isIn) => isIn && router.refresh());
    }, [lang]);
    useEffect(DictionaryAsset.moved, [location.href]);
    //? An unmatched path never gets here (useLocation sends it to /404), and every app has a root layout, generated if
    //? need be: none means the table misplaced them, which used to render an empty page with nothing in the console.
    if (location.pathRoute.renderRootLayouts.length === 0)
      throw new WebkitError(
        "noRootLayout",
        `[csr] no root layout for ${location.pathRoute.path}: the route table put none of its layouts at the root`,
      );
    return (
      <csrContext.Provider value={csrValues}>
        <RenderLayer
          renders={location.pathRoute.renderRootLayouts}
          index={0}
          params={location.params}
          searchParams={location.searchParams}
        />
      </csrContext.Provider>
    );
  };

  //? CSR.Bridge writes the store after a page renders; seeded here, the first page's first effect reads the URL's query.
  st.set({ searchParams: parseSearchParams(csrLocation.search) });
  const el = document.getElementById("root");
  if (!el) throw new WebkitError("noRootElement", "No root element");
  CsrHead.begin();
  //? React takes the whole app away on an error no boundary caught. Passing this drops its default, so it reports too.
  const onUncaughtError = (error: unknown) => {
    if (typeof reportError === "function") reportError(error);
    else console.error(error);
    setTimeout(() => root.render(<RenderFailure error={error} onRetry={() => root.render(<RouterProvider />)} />), 0);
    NativeSplash.hide();
  };
  //? It drops React's own log, so `akan start` keeps that one, which names the component.
  const isBuilt = process.env.AKAN_BUNDLE_COMMAND === "build";
  const root = ReactDOM.createRoot(el, {
    onUncaughtError,
    ...(isBuilt ? { onCaughtError: CsrPageErrors.caught } : {}),
  });
  root.render(<RouterProvider />);
};

/**
 * Swaps the route modules of a running CSR bundle — what a dev server calls when a page, layout or overrides module
 * changed. History, mounted pages and stores stay; `false` means the set of routes changed and the page must reload.
 */
export const replacePages = async (context: CsrRouteContext) => (await CsrRouteTable.active?.replace(context)) ?? false;

function initializeMobileTargetFromSearch() {
  if (window.__AKAN_MOBILE_TARGET__) return;

  const params = new URLSearchParams(window.location.search);
  const name = params.get("akanMobileTarget");
  if (!name) return;

  const basePath = params.get("akanMobileBasePath")?.replace(/^\/+|\/+$/g, "") ?? "";
  const indexPath = params.get("akanMobileIndexPath") ?? undefined;
  const incomingPage = params.get("akanMobileIncomingPage") ?? undefined;
  window.__AKAN_MOBILE_TARGET__ = {
    name,
    basePath,
    ...(indexPath ? { indexPath } : {}),
    ...(incomingPage ? { incomingPage } : {}),
  };
}

type PageAddress = Pick<Location, "pathname" | "search" | "hash">;

function onLang(location: PageAddress, lang: string | null, locales: string[]) {
  const [, first = "", ...rest] = location.pathname.split("/");
  const segments = [lang ?? "", ...(locales.includes(first) ? rest : [first, ...rest])].filter((segment) => segment);
  const search = new URLSearchParams(location.search);
  search.delete(deviceLangParam);
  const query = search.toString();
  return `/${segments.join("/")}${query ? `?${query}` : ""}${location.hash}`;
}

// `indexPath` is relative to the basePath, as the router's own stack root is.
function mobileHomeHref(lang: string, target: { basePath?: string; indexPath?: string }, location: PageAddress) {
  const { pathname: indexPathname, search: indexQuery, hash: indexHash } = Href.split(target.indexPath ?? "");
  const segments = [lang, target.basePath, indexPathname]
    .flatMap((part) => (part ?? "").split("/"))
    .filter((segment) => segment.length > 0);
  const query = [indexQuery, location.search.slice(1)].filter(Boolean).join("&");
  const hash = location.hash || (indexHash ? `#${indexHash}` : "");
  return `/${segments.join("/")}${query ? `?${query}` : ""}${hash}`;
}
