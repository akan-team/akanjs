"use client";
import type { AnimatedComponent, Interpolation, SpringValue } from "@react-spring/web";
import type { ReactDOMAttributes } from "@use-gesture/react/dist/declarations/src/types";
import type { PromiseOrObject } from "akanjs/base";
import { type ComponentProps, type ReactNode, type RefObject, useContext } from "react";
import type { TailwindBreakpoint } from "./frameConfig";
import type { PageNotices } from "./pageNotices";
import type { RouteDefinition } from "./route/RouteDefinition";
import type { RouterInstance } from "./router";
import { sharedContext } from "./sharedContext";
import type { TransitionType } from "./transitionTypes";
import type { ReactFont } from "./types";

export type PageSafeAreaConfig =
  | boolean
  | "top"
  | "bottom"
  | {
      top?: boolean;
      bottom?: boolean;
      android?: "auto" | "edge-to-edge" | "none";
    };
/** The sides whose chrome the page runs under instead of below. */
export type PageOverlayConfig = boolean | "top" | "bottom";

/** How a page's navbar moves when it transitions; see `PageConfig.navbarMotion`. */
export type NavbarMotion = "crossfade" | "page";
/** `"stream"` flushes the shell (`Loading` included) then streams; a redirect in suspended content becomes a client one.
 * `"block"` buffers the whole document, so an error in slow content can still render a clean error page.
 * `"static"` buffers it too and sends the HTML alone, without the framework's scripts: links load the next page whole,
 * and no hook, event handler or store runs. For a page that is only read, such as terms or an article. */
export type SsrRenderMode = "stream" | "block" | "static";

/** A value per breakpoint of `insetBreakpoints`, each from its own width up, and `base` below the first. */
export interface ResponsiveValue<Value> extends Partial<{ [name in TailwindBreakpoint]: Value }> {
  base: Value;
}
/** Px per breakpoint. */
export type ResponsiveInset = ResponsiveValue<number>;
export interface PageCacheConfig {
  /** Milliseconds the page is kept, in place of the server's own time (30 seconds by default). */
  ttl?: number;
  /** Names `PageCacheControl.invalidate({ tags })` drops the page by, beside those its layouts give. */
  tags?: readonly string[];
}
export interface PageConfig {
  /**
   * How the page comes in and leaves in the app (CSR), or one way per breakpoint: `{ base: "stack", lg: "none" }`. The
   * width as the page moves decides, so one that slid in leaves in place once the window is wide.
   */
  transition?: TransitionType | ResponsiveValue<TransitionType>;
  /**
   * How long the page before this one stays on screen, and usable, while this one is drawn, where it is switched in
   * place (`transition: "none"`): milliseconds, 2000 by default, after which this page shows with its loading views, or
   * `"untilDrawn"`. A page that slides in does not wait. On a layout it holds for every page under it.
   */
  previousPageStays?: number | "untilDrawn";
  safeArea?: PageSafeAreaConfig;
  /** Top chrome reservation in px, or px per breakpoint. Use true for the default 48px reservation. */
  topInset?: number | boolean | ResponsiveInset;
  /** Bottom chrome reservation in px, or px per breakpoint. Use true for the default 48px reservation. */
  bottomInset?: number | boolean | ResponsiveInset;
  /**
   * Lays the page under its top or bottom chrome (safe area and inset) instead of below it, so a translucent bar has
   * content scrolling beneath it. The page pads its own scrollers by `--akan-overlay-top` / `--akan-overlay-bottom`,
   * and an overlaid side's safe area defaults to transparent.
   */
  overlay?: PageOverlayConfig;
  /**
   * How the navbar (`Layout.Navbar`'s top inset and its back button) moves when this page transitions.
   * `"crossfade"`, the default, keeps one bar in place and crossfades the two pages' bars, as UIKit's does; between a
   * page with a bar and one without, the bar's height folds away. `"page"` moves each bar with its page, as a part of
   * the page, for a bar that is the page's own surface (translucent, or with no fill of its own).
   */
  navbarMotion?: NavbarMotion;
  gesture?: boolean;
  cache?: boolean;
  /**
   * `false` keeps the page mounted across its addresses, such as the rooms of a chat: a move from the one on screen to
   * the next draws the next in the same instance, once its render for that address is ready. What both draw keeps its
   * state, a video playing or a list scrolled, so what belongs to one address alone (typed text, a scroll place of its
   * own, an open sheet, a timer) takes a `key` that names it. `Load.Units` and `Load.Edit` follow the address by
   * themselves, and those of a layout that does not read it stay as they are. Back to an address the instance has left
   * reads it again, the one on screen staying meanwhile for `previousPageStays`, two seconds at most: with the server
   * out of reach that ends in a notice, where a page without this comes back from memory.
   *
   * In the app (CSR) it counts where the page turns in place (`transition: "none"`); one that slides in, or is opened
   * from another page, is an instance of its own, and a `cache` page is one instance already. On the web a page stays
   * mounted as it is, but for one with a `.loading()`, which this keeps as well: its loading view then shows as the page
   * is opened and `atPress`.
   */
  remount?: boolean;
  /**
   * On a layout, in the app (CSR): the pages under it that turn without a transition (`transition: "none"`, a tab bar's
   * pages) are drawn under one instance of it and of the layouts above it, as a web page's layout already outlives its
   * pages. Its render runs once for them, and again in place when the page in front differs in a query it declares
   * with `.search()`, keeping what it drew until the new render settles; a param it declares keeps an instance per value.
   * What it draws by the path belongs in a client component reading `usePage()`. A page that moves in keeps a chain of
   * its own, and one whose transition follows the width stays as it came: under the instance, it leaves in place.
   * Not inherited by the layouts and pages under it.
   */
  keep?: boolean;
  /** Initial full-document SSR strategy. Defaults to `"stream"`. */
  ssr?: SsrRenderMode;
  /**
   * Opt-in suffix-only RSC commits: the page's `.head()` is plain `title`, `meta` and `link` tags, and the layouts
   * above it draw on the server only from the args they declare. A move to a sibling page, or to another param or
   * query of this page that no layout above declares with `.param()` or `.search()`, then renders the page alone and
   * keeps those layouts as drawn; what follows the path in them is read on the client (`usePathCtx()`, `Link`'s
   * `activeClassName`). A page without it is always fetched and committed whole.
   */
  rscPatchHeadSafe?: boolean;
  /** `false` answers a `Link` prefetch of the page (on a layout, of every page under it) without rendering it, for a
   * render with a side effect such as counting a view; the click renders it as usual. */
  prefetch?: boolean;
  /** `false` keys the page in the RSC and HTML result caches on its query exactly as requested (on a layout, every
   * page under it), for a page whose output follows parameter order or a tracking parameter it reads without declaring
   * it with `.search()`. By default the key sorts the query and leaves out `AKAN_ROUTE_CACHE_TRACKING_PARAMS`. */
  canonicalQuery?: boolean;
  /**
   * How the server keeps the page, on a layout every page under it. It turns no cache on: a page that reads its
   * visitor is never kept, nor one where the server's cache is off.
   */
  pageCache?: PageCacheConfig;
  /**
   * The screen a native app's deep link lays under the page when it opens the app on it with nothing behind, so Back
   * and the edge swipe go where a person who walked there would: a route pattern whose params come from the link
   * (`"/org/:orgId"`), and its own `stackOn` chains on. On a layout it holds for every page below it, the route it
   * names included, where it ends the chain. Left out, the link's leading segments that are routes stack under it.
   */
  stackOn?: string;
  topSafeAreaColor?: string;
  bottomSafeAreaColor?: string;
  /** Keeps the route (on a `_layout`, its whole directory) out of `akan build` while `akan start` serves it. Write a
   * literal `true`/`false`: the build reads it off the source without evaluating the module. */
  devOnly?: boolean;
}

export interface CsrState {
  transition: TransitionType;
  /** The declared per-breakpoint transition; `transition` and `gesture` hold their value at the width they resolved at. */
  responsiveTransition?: ResponsiveValue<TransitionType>;
  previousPageStays?: PageConfig["previousPageStays"];
  topSafeArea: number;
  bottomSafeArea: number;
  topInset: number;
  bottomInset: number;
  /** The declared per-breakpoint insets; `topInset`/`bottomInset` hold their value at the width they resolved at. */
  responsiveInset?: { top: ResponsiveInset; bottom: ResponsiveInset };
  /** Web only: the sides whose safe area `env(safe-area-inset-*)` measures, since a browser tells script nothing. */
  safeAreaEnv?: { top: boolean; bottom: boolean };
  overlay?: { top: boolean; bottom: boolean };
  /** Set when the page declares one; left out, the navbar crossfades. */
  navbarMotion?: NavbarMotion;
  gesture: boolean;
  cache: boolean;
  remount?: false;
  ssr: SsrRenderMode;
  topSafeAreaColor?: string;
  bottomSafeAreaColor?: string;
}
/** @internal */
export const DEFAULT_TOP_INSET = 48;
/** @internal */
export const DEFAULT_BOTTOM_INSET = 60;
export interface PageProps {
  params: { [key: string]: string };
  searchParams: { [key: string]: string | string[] };
}
export interface LayoutProps extends PageProps {
  children: ReactNode;
}
export interface PageLoadingProps {
  params: { [key: string]: string };
}
export interface LayoutLoadingProps extends PageLoadingProps {
  children: ReactNode;
}
export interface LayoutNotFoundProps extends PageProps {
  pathname: string;
}
export interface LayoutErrorProps extends LayoutNotFoundProps {
  error?: unknown;
  digest?: string;
}
export type Head = ReactNode;
export type GenerateHead = (props: PageProps) => PromiseOrObject<Head | null | undefined>;
export interface AkanHeadSnapshotNode {
  tag: "title" | "meta" | "link";
  attrs?: Record<string, string>;
  text?: string;
}
export interface AkanHeadSnapshotV1 {
  version: 1;
  nodes: AkanHeadSnapshotNode[];
}
export interface ResolvedHead {
  node: Head | null | undefined;
  headSnapshot?: AkanHeadSnapshotV1;
}
export type ResolveHeadResult = Head | ResolvedHead | null | undefined;
export type ResolveHead = (props: PageProps) => PromiseOrObject<ResolveHeadResult>;
/** @internal */
export type HeadProps = PageProps;
export type PageRender = (props: PageProps) => PromiseOrObject<ReactNode>;
export type LayoutRender = (props: LayoutProps) => PromiseOrObject<ReactNode>;
export type PageLoadingRender = (props: PageLoadingProps) => PromiseOrObject<ReactNode>;
export type LayoutLoadingRender = (props: LayoutLoadingProps) => PromiseOrObject<ReactNode>;
export type LayoutNotFoundRender = (props: LayoutNotFoundProps) => PromiseOrObject<ReactNode>;
export type LayoutErrorRender = (props: LayoutErrorProps) => PromiseOrObject<ReactNode>;
export interface RouteGuardProps {
  params: Record<string, string>;
  searchParams: Record<string, string | string[]>;
  /** MCP is listing the screen, so no argument is known: a guard reading one throws `RouteArgPending`. */
  listing?: boolean;
  /** The CSR target's in-app path; a server request's own URL gives it when this is left off. */
  path?: string;
}
export type RouteGuard = (props: RouteGuardProps) => Promise<void>;
export interface RouteRender {
  render: LayoutRender | PageRender;
  isAsync?: boolean;
  /** CSR: a page's render reads the query; a layout's reads only the params of its own path (`paramNames`). */
  kind?: "page" | "layout";
  /** A layout's own `pageConfig.keep`: the cut under which the pages that turn in place share what is above. */
  keep?: boolean;
  paramNames?: string[];
  Loading?: LayoutLoadingRender | PageLoadingRender;
  /** Loads the module and fills `Loading` without running `render`/`resolveHead` (the suffix compose path). */
  resolveLoading?: () => void | Promise<void>;
  NotFound?: LayoutNotFoundRender;
  Error?: LayoutErrorRender;
  resolveNotFound?: () => PromiseOrObject<LayoutNotFoundRender | undefined>;
  resolveError?: () => PromiseOrObject<LayoutErrorRender | undefined>;
  resolveHead?: ResolveHead;
  /** Parses the declared args without rendering, so a path value the type refuses answers not-found before any byte. */
  checkArgs?: (props: PageProps) => Promise<void>;
  /** The route's `.guard()`, which `RouteGuards.run` calls root layout first, ahead of every layout body. */
  guard?: RouteGuard;
  getPageConfig?: () => PromiseOrObject<PageConfig | undefined>;
  getLayoutPageConfig?: () => PromiseOrObject<PageConfig | undefined>;
  /** A root layout's `theme`, readable before it renders. */
  getLayoutTheme?: () => PromiseOrObject<string | undefined>;
  /** A root layout's `viewport`, readable before it renders: the document shell writes it ahead of the body. */
  getLayoutViewport?: () => PromiseOrObject<RouteViewport | undefined>;
  /** A root layout's `manifest`, which the server answers at the URL its documents link. */
  getLayoutManifest?: () => PromiseOrObject<WebAppManifest | undefined>;
  /** The `page()` chain behind a page render, when it was declared as one — what a page prompt is read off. */
  getRouteDefinition?: () => PromiseOrObject<RouteDefinition | undefined>;
  getSearchNames?: () => PromiseOrObject<string[]>;
  /** A server level's `.breakpoint()`s with what each reads in this request, for the watch drawn beside its output. */
  getBreakpointWatch?: () => PromiseOrObject<{
    drawn: Partial<Record<TailwindBreakpoint, boolean>>;
    scope: "page" | "all";
  } | null>;
  /** The params the level reads beyond `lang`. */
  getParamNames?: () => PromiseOrObject<string[]>;
}
export interface RouteViewport {
  /** `viewport-fit=cover`: the page runs under the notch and home indicator, and `env(safe-area-inset-*)` measures them. */
  fitCover?: boolean;
  /** What the on-screen keyboard resizes; `resizes-content` shrinks the layout viewport, and `dvh` with it. */
  interactiveWidget?: "resizes-visual" | "resizes-content" | "overlays-content";
  /** The browser chrome's color: one for every theme, or one per theme name the app switches between. */
  themeColor?: string | { [theme: string]: string };
}
export interface WebAppManifestIcon {
  src: string;
  sizes?: string;
  type?: string;
  purpose?: string;
  [key: string]: unknown;
}
export interface WebAppManifestFileHandler {
  /** The page that opens; `useIncoming()` lists the files there. */
  action: string;
  /** The endings, with their dot, by MIME type. */
  accept: { [mime: string]: string | string[] };
  [key: string]: unknown;
}
export interface WebAppManifest {
  name?: string;
  shortName?: string;
  startUrl?: string;
  scope?: string;
  display?: "fullscreen" | "standalone" | "minimal-ui" | "browser" | (string & {});
  displayOverride?: string[];
  orientation?: string;
  themeColor?: string;
  backgroundColor?: string;
  description?: string;
  lang?: string;
  dir?: "ltr" | "rtl" | "auto";
  icons?: WebAppManifestIcon[];
  categories?: string[];
  screenshots?: WebAppManifestIcon[];
  /** Files the installed app opens, in Chrome and Edge on a computer. */
  fileHandlers?: WebAppManifestFileHandler[];
  [key: string]: unknown;
}
export interface PageModule {
  default?: PageRender;
  pageConfig?: PageConfig;
  head?: Head;
  generateHead?: GenerateHead;
  Loading?: PageLoadingRender;
  guard?: RouteGuard;
}
export interface LayoutModule {
  default?: LayoutRender;
  pageConfig?: PageConfig;
  head?: Head;
  generateHead?: GenerateHead;
  guard?: RouteGuard;
  fonts?: ReactFont[];
  manifest?: WebAppManifest;
  theme?: string;
  reconnect?: boolean;
  wsConnect?: boolean;
  notices?: PageNotices;
  layoutStyle?: "mobile" | "web";
  viewport?: RouteViewport;
  Loading?: LayoutLoadingRender;
  NotFound?: LayoutNotFoundRender;
  Error?: LayoutErrorRender;
}
export type RouteModule = PageModule | LayoutModule;
export interface Route {
  PageConfig?: PageConfig;
  pageConfig?: PageConfig;
  layoutPageConfig?: PageConfig;
  path: string;
  renderPage?: RouteRender;
  renderLayout?: RouteRender;
  /** `renderLayout` is a generated `__root_layout`: a root boundary the page generator found. */
  isRootLayout?: boolean;
  /** Synthetic layout render from a `_overrides.tsx` at this node; wraps the subtree in a UI-override provider. */
  renderOverrides?: RouteRender;
  pageIncludesOwnLayout?: boolean;
  loader?: () => unknown;
  pageState?: PageState;
  pageConfigChain?: PageConfig[];
  explicitPageConfigKeys?: Partial<Record<keyof PageConfig, boolean>>;
  children: Map<string, Route>;
}

export type AnimatedDivProps = ComponentProps<AnimatedComponent<"div">>;
export type TransitionStyle = AnimatedDivProps["style"];

export interface SafeAreaTransition {
  containerStyle: TransitionStyle;
}
export interface ContainerTransition {
  containerStyle: TransitionStyle;
  contentStyle: TransitionStyle;
  prevContentStyle: TransitionStyle;
}
export interface PageTransition {
  containerStyle: TransitionStyle;
  contentStyle: TransitionStyle;
}
export interface CsrTransitionStyles {
  topSafeArea: SafeAreaTransition | null;
  page: PageTransition | null;
  prevPage: PageTransition | null;
  topInset: ContainerTransition | null;
  bottomInset: ContainerTransition | null;
  topLeftAction: ContainerTransition | null;
  bottomSafeArea: SafeAreaTransition | null;
}

export type PageState = CsrState & {
  topInset: number;
  bottomInset: number;
};

export interface Location {
  href: string;
  pathname: string;
  search: string;
  params: { [key: string]: string };
  searchParams: { [key: string]: string | string[] };
  pathRoute: PathRoute;
  hash: string;
  entryId?: string; // the history entry this location is; a replace within one route keeps it
}
export type CsrNavigationPhase = "idle" | "preparing" | "transitioning";
export type CsrNavigationKind = "push" | "replace" | "back" | "popForward" | "popBack";
export interface NavigationIntent {
  id: number;
  kind: CsrNavigationKind;
  from: Location;
  to: Location;
  scrollTop: number;
  scrollToTop?: boolean;
  createdAt: number;
}
/** @internal */
export interface LocationState {
  location: Location;
  prevLocation: Location | null;
  pendingLocation?: Location | null;
  navigationIntent?: NavigationIntent | null;
  phase: CsrNavigationPhase;
}
export interface History {
  type: "initial" | "forward" | "back";
  locations: Location[];
  scrollMap: Map<string, number>;
  idxMap: Map<string, number>;
  cachedLocationMap: Map<string, Location>;
  idx: number;
  dormant?: Set<string>; // entry ids a restored stack holds without a page until one is visited
  account?: CsrStackAccount;
}
export interface CsrStackAccount {
  token: string | null; // what `getAuthToken()` answered for the pages the stack holds
  generation: number; // account changes so far: a page drawn again mounts under a key of its generation
  leaving?: { key: string; generation: number; entryId?: string }; // the page on screen at the change, kept as drawn until it is left; with `entryId`, until that very entry is
  server?: string | null; // the server they were drawn for, `null` for the home server
}

/** @internal */
export interface RouterProps {
  push: (path: string) => void;
  replace: (path: string) => void;
  refresh: () => void;
  back: () => void | Promise<void>;
}

export type CsrPageType = "current" | "prev" | "pending" | "cached";
export interface CsrStackEntry {
  key: string; // the page container's identity: the entry, or the route itself for a `cache` page
  location: Location;
  pageType: CsrPageType;
  zIndex: number;
  /** Runs the page for the instance on screen, which takes over what it answers, and draws nothing itself. */
  isAhead?: boolean;
}

export interface RouteState {
  clientWidth: number;
  clientHeight: number;
  location: Location;
  prevLocation: Location | null;
  pendingLocation: Location | null;
  stackEntries: CsrStackEntry[];
  navigationIntent: NavigationIntent | null;
  phase: CsrNavigationPhase;
  isBackgrounded: boolean;
  history: RefObject<History>;
  topSafeAreaRef: RefObject<HTMLDivElement | null>;
  bottomSafeAreaRef: RefObject<HTMLDivElement | null>;
  prevPageContentRef: RefObject<HTMLDivElement | null>;
  pageContentRef: RefObject<HTMLDivElement | null>;
  frameRootRef: RefObject<HTMLDivElement | null>;
  onBack: RefObject<{ [K in TransitionType]?: () => Promise<void> }>;
  router: RouterInstance;
  pathRoutes: PathRoute[];
  registerFrameSlot: (path: string, slot: FrameSlotRegistration, bucket?: FrameSlotBucket) => () => void;
  frameLayout: FrameLayoutState;
}

export type UseCsrTransition = CsrTransitionStyles & {
  pageBind: (...args: unknown[]) => ReactDOMAttributes;
  pageClassName: string;
  transDirection: "vertical" | "horizontal" | "none";
  transUnitRange: number[];
  transUnit: SpringValue<number>;
  transPercent: Interpolation<number>;
  transProgress: Interpolation<number>;
};

export type CsrContextType = RouteState & UseCsrTransition;
// The web's SSR tree has no CSR shell, so no provider: its refs still exist, empty, as a mounted page's are before commit.
/** @internal */
export const csrContext = /* @__PURE__ */ sharedContext<CsrContextType>("csr", {
  history: { current: null },
  topSafeAreaRef: { current: null },
  bottomSafeAreaRef: { current: null },
  prevPageContentRef: { current: null },
  pageContentRef: { current: null },
  frameRootRef: { current: null },
  onBack: { current: {} },
} as unknown as CsrContextType);
export const useCsr = () => {
  const contextValues = useContext(csrContext);
  return contextValues;
};

export interface PathContextType {
  pageType: CsrPageType;
  pageKey?: string;
  location: Location;
  /** An SSR page's: `location` is the request's, and in the browser the store holds the router's live one. */
  followsRouter?: boolean;
  prefix?: string;
  gestureEnabled: boolean;
  setGestureEnabled: (enabled: boolean) => void;
  registerFrameSlot: (slot: FrameSlotRegistration) => () => void;
}
/** @internal */
export const pathContext = /* @__PURE__ */ sharedContext<PathContextType>("path", {} as unknown as PathContextType);
//? A layout that keeps (`pageConfig.keep`) is drawn around its pages and follows the one on screen, so its path value
//? changes at every turn. React marks every reader of a context under a provider whose value changed, the ones under a
//? nearer provider of the same context too, so given `pathContext` that layout redrew every reader in every page
//? under it, hidden ones included, at each turn. It hands its value down in contexts of its own, and the scope, a
//? value that never changes for a wrapper, names the pair a reader is under.
/** @internal */
export const keptPathContext = /* @__PURE__ */ sharedContext<PathContextType>(
  "keptPath",
  {} as unknown as PathContextType,
);
/** @internal */
export const frameScopeContext = /* @__PURE__ */ sharedContext<"page" | "kept">("frameScope", "page");
export const usePathCtx = () => {
  const contextValues = useContext(useContext(frameScopeContext) === "kept" ? keptPathContext : pathContext);
  return contextValues;
};

//? `prev` is shown under the current page for a swipe back; `hidden` is parked, its effects stopped.
export type PageActivity = "current" | "prev" | "pending" | "hidden";
/** @internal */
export interface PageActivityState {
  activity: PageActivity;
  focused: boolean;
}
/** @internal */
export const pageActivityContext = /* @__PURE__ */ sharedContext<PageActivityState>("pageActivity", {
  activity: "current",
  focused: true,
});
/** @internal */
export const keptPageActivityContext = /* @__PURE__ */ sharedContext<PageActivityState>("keptPageActivity", {
  activity: "current",
  focused: true,
});
/** @internal The activity of the frame wrapper a component is under: its page's, or that of the layout that keeps around it. */
export const usePageActivityState = () =>
  useContext(useContext(frameScopeContext) === "kept" ? keptPageActivityContext : pageActivityContext);

export interface PathRoute {
  path: string;
  pathSegments: string[];
  /** The not-found view a path no page matches draws, under the layouts it reached. */
  notFound?: true;
  /** The pages matched ahead of this one that take some of its paths, as `/:lang/chat/new` does of `/:lang/chat/:id`. */
  shadowedBy?: string[];
  renderPage: RouteRender;
  pageState: PageState;
  pageConfigChain?: PageConfig[];
  explicitPageConfigKeys?: Partial<Record<keyof PageConfig, boolean>>;
  renderRootLayouts: RouteRender[];
  renderLayouts: RouteRender[];
  resolveHead?: ResolveHead;
  /**
   * The layouts' part of `resolveHead`, which a partial commit keeps on screen while it swaps the page's part;
   * `resolveHead` must equal this merged with the page's own head by `RouteHead.mergePage`.
   */
  resolveLayoutsHead?: ResolveHead;
}

export type FrameSlotScope = "page" | "layout";
export type FrameSlotType = "topInset" | "bottomInset";
export type FrameSlotBucket = "active" | "pending";
/** @internal */
export type FrameLayer = "page" | "topChrome" | "bottomChrome" | "keyboard" | "overlay";
export type FrameSlotRole = "topChrome" | "bottomChrome" | "keyboardAccessory";
export type FramePlatformProfile = "ios" | "android" | "web" | "mobileWeb";
export interface FrameViewportState {
  width: number;
  height: number;
  visualWidth: number;
  visualHeight: number;
  visualOffsetTop: number;
}
export interface KeyboardFrameState {
  height: number;
  offset: number;
  visible: boolean;
  sticky: boolean;
  frozen?: boolean;
  source?: "native" | "visualViewport" | "fallback";
  animationDuration?: number;
  animationEasing?: string;
  /** The page's content ends at the keyboard, as UIKit's keyboard layout guide does: an iOS shell no longer pans. */
  avoidsContent?: boolean;
}
export interface FrameContentViewportState {
  top: number;
  bottom: number;
  height: number;
}
export interface KeyboardAccessoryFrameState {
  top: number;
  bottom: number;
  height: number;
  visible: boolean;
  slotHeight: number;
}
/** @internal */
export interface FrameSnapshot {
  location: Location;
  pageState: PageState;
  viewport: FrameViewportState;
  frameSlots: FrameSlotRegistration[];
  measuredAt: number;
}
/** @internal */
export interface TransitionActionContext {
  plan: TransitionPlan;
}
/** @internal */
export interface TransitionAction {
  type: "page" | "topChrome" | "bottomChrome" | "keyboard" | "safeArea" | (string & {});
  run: (ctx: TransitionActionContext) => Promise<void> | void;
}
/** @internal */
export interface TransitionPlan {
  id: number;
  intent: NavigationIntent;
  type: TransitionType;
  direction: "forward" | "back";
  fromFrame: FrameSnapshot;
  toFrame: FrameSnapshot;
  actions: TransitionAction[];
  duration: number;
}
export interface FrameLayerZIndex {
  page: number;
  previousPage: number;
  cachedPage: number;
  topChrome: number;
  bottomChrome: number;
  keyboard: number;
  overlay: number;
}
export interface FrameLayoutState {
  viewport: FrameViewportState;
  keyboard: KeyboardFrameState;
  contentViewport: FrameContentViewportState;
  keyboardAccessory: KeyboardAccessoryFrameState;
  contentAnchor?: "bottom";
  platformProfile: FramePlatformProfile;
  zIndex: FrameLayerZIndex;
  pageStateByPath: Map<string, PageState>;
}
export interface FrameSlotRegistration {
  scope?: FrameSlotScope;
  type: FrameSlotType;
  role?: FrameSlotRole;
  contentAnchor?: "bottom";
  height?: number;
  estimatedHeight?: number;
  source?: "navbar" | "topInset" | "bottomInset" | "bottomTab" | (string & {});
  cache?: boolean;
}

/** @internal */
export interface LayoutFallbackRoute {
  path: string;
  pathSegments: string[];
  renderRootLayouts: RouteRender[];
  renderLayouts: RouteRender[];
}

/** @internal */
export interface RouteGuide {
  pathSegment: string;
  pathRoute?: PathRoute;
  /** CSR: the page a path under this node that no route matches draws, made for the pathname that was asked for. */
  notFoundRouteOf?: (pathname: string) => PathRoute;
  children: { [key: string]: RouteGuide };
}
