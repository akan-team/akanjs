# `akanjs/client`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
/** @internal */
export declare const ANDROID_KEYBOARD_ANIMATION_EASING = "cubic-bezier(0.2, 0, 0, 1)";

/** @internal */
export type AkanFrameCssVarName = "--akan-bottom-inset" | "--akan-bottom-safe-area" | "--akan-content-height" | "--akan-overlay-bottom" | "--akan-overlay-top" | "--akan-page-padding-bottom" | "--akan-page-padding-top" | "--akan-top-inset" | "--akan-top-safe-area" | `--akan-${"bottom" | "top"}-inset-${InsetBreakpoint}` | `--akan-${"bottom" | "top"}-inset-visibility-${InsetBreakpoint}` | `--akan-${"bottom" | "top"}-inset-visibility`;

/** @internal */
export type AkanFrameCssVars = CSSProperties & {
    [name in AkanFrameCssVarName]?: string;
};

export interface AkanHeadSnapshotNode {
    tag: "link" | "meta" | "title";
    attrs?: Record<string, string>;
    text?: string;
}

export interface AkanHeadSnapshotV1 {
    version: 1;
    nodes: AkanHeadSnapshotNode[];
}

export declare class AkanNotFoundError extends AkanError<"notFound"> {
    readonly digest = "AKAN_NOT_FOUND";
    constructor();
}

export declare class AkanRedirectError extends AkanError<"redirect"> {
    readonly location: string;
    readonly method: RedirectMethod;
    readonly status: RedirectStatus;
    readonly digest = "AKAN_REDIRECT";
    constructor(location: string, method?: RedirectMethod, status?: RedirectStatus);
}

export interface AllDictionary {
    [key: string]: Dictionary;
}

export type AnimatedDivProps = ComponentProps<AnimatedComponent<"div">>;

export type BackgroundEvent<Kind extends BackgroundKind> = NonNullable<BackgroundHandlers[Kind]> extends (event: infer Event, run: BackgroundRun) => unknown ? Event : string;

export interface BackgroundHandlers {
    push?: (message: Omit<PushMessage, "late">, run: BackgroundRun) => BackgroundResult;
    transfer?: (end: TransferEnd, run: BackgroundRun) => BackgroundResult;
    place?: (event: Omit<PlaceEvent, "late">, run: BackgroundRun) => BackgroundResult;
    positions?: (event: {
        points: TrackPoint[];
    }, run: BackgroundRun) => BackgroundResult;
    device?: (event: KeptDeviceEvent, run: BackgroundRun) => BackgroundResult;
    schedule?: Record<string, BackgroundSchedule>;
}

export type BackgroundKind = keyof BackgroundHandlers;

export type BackgroundResult = Promise<boolean | undefined | void> | boolean | undefined;

export interface BackgroundRun {
    signal: AbortSignal;
}

/** @internal */
export declare const BreakpointWatch: ({ drawn, scope }: BreakpointWatchProps) => null;

export declare class ClientRouteError extends AkanError<ClientRouteErrorCode> {
}

export type ClientRouteErrorCode = "invalidPageApp" | "invalidPageConfig" | "invalidPagePrompt" | "invalidRouteChain" | "invalidRouteModule";

export interface ClientRuntime {
    msg: RuntimeMsg;
    Err: RuntimeErr;
    usePage: () => RuntimePage;
    fetch: RuntimeFetch;
    sig: Record<PropertyKey, unknown>;
}

export declare class ClientRuntimeError extends AkanError<ClientRuntimeErrorCode> {
}

export type ClientRuntimeErrorCode = "clientOnly" | "deviceNotLoaded" | "dictionaryLate" | "dictionaryNotFound" | "nonErrorRefusal" | "offsiteRefused" | "routerNotInitialized" | "runtimeNotRegistered" | "scriptNotLoaded";

export interface ContainerTransition {
    containerStyle: TransitionStyle;
    contentStyle: TransitionStyle;
    prevContentStyle: TransitionStyle;
}

export type CsrContextType = RouteState & UseCsrTransition;

/** @internal */
export declare class CsrLocation {
    constructor();
    view(href: string): void;
    get href(): string;
    get pathname(): string;
    shown(href: string): string;
    get search(): string;
    get hash(): string;
    get state(): unknown;
    strip(href: string): string;
    entry(): {
        idx: number | undefined;
        href: string;
        from: string | undefined;
    };
    observe(): {
        idx: number | undefined;
        href: string;
        from: string | undefined;
    };
    get shownHref(): string;
    onceBack(run: () => void): void;
    push(state: unknown, href: string): void;
    replace(state: unknown, href?: string): void;
    static idxOf(state: unknown): number | undefined;
    onBack(listener: (idx: number) => void): void;
    onPop(listener: (event: PopStateEvent) => void): void;
    go(steps: number): void;
    leaving(moving: unknown): void;
    isLeaving(): boolean;
    back(): Promise<void>;
    assign(href: string): void;
    relocate(href: string): void;
    reload(): void;
}

export type CsrNavigationKind = "back" | "popBack" | "popForward" | "push" | "replace";

export type CsrNavigationPhase = "idle" | "preparing" | "transitioning";

export type CsrPageType = "cached" | "current" | "pending" | "prev";

export interface CsrStackAccount {
    token: null | string;
    generation: number;
    leaving?: {
        key: string;
        generation: number;
        entryId?: string;
    };
    server?: null | string;
}

export interface CsrStackEntry {
    key: string;
    location: Location;
    pageType: CsrPageType;
    zIndex: number;
    isAhead?: boolean;
}

export interface CsrState {
    transition: TransitionType;
    responsiveTransition?: ResponsiveValue<TransitionType>;
    previousPageStays?: PageConfig["previousPageStays"];
    topSafeArea: number;
    bottomSafeArea: number;
    topInset: number;
    bottomInset: number;
    responsiveInset?: {
        top: ResponsiveInset;
        bottom: ResponsiveInset;
    };
    safeAreaEnv?: {
        top: boolean;
        bottom: boolean;
    };
    overlay?: {
        top: boolean;
        bottom: boolean;
    };
    navbarMotion?: NavbarMotion;
    gesture: boolean;
    cache: boolean;
    remount?: false;
    ssr: SsrRenderMode;
    topSafeAreaColor?: string;
    bottomSafeAreaColor?: string;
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

/** @internal */
export declare const DEFAULT_BOTTOM_INSET = 60;

/** @internal */
export declare const DEFAULT_TOP_INSET = 48;

export type DataAction = "edit" | "remove" | "view" | ReactElement | null | undefined;

export type DataColumn<L> = string | {
    key: keyof L;
    title?: string;
    value?: (value: any, model: L) => boolean | null | number | object | string | undefined;
    responsive?: boolean;
    render?: (value: any, model: L) => ReactNode;
    only?: "admin" | "user";
};

export interface DataMenu {
    [key: string]: DataMenuItem;
}

export interface DataMenuItem {
    key: string;
    icon: ReactNode;
    label?: string;
    render: () => ReactNode;
}

export interface DataTool {
    key: string;
    render: () => ReactNode;
}

export interface DeepLinkOptions extends RouteOptions {
    resetStack?: boolean;
}

export declare class Device {
    static instance: Device | null;
    static load({ lang, supportLanguages, }: {
        lang?: string;
        supportLanguages?: readonly string[] | string[];
    }): Promise<Device>;
    static getDevice(): Device;
    info: DeviceInfo;
    lang: string;
    topSafeArea: number;
    bottomSafeArea: number;
    isMobile: boolean;
    keyboardAnimationMs: number;
    keyboardHeight: number;
    constructor({ lang, info, topSafeArea, bottomSafeArea, native }: DeviceInitOption);
    setPageContentRef(pageContentRef: RefObject<HTMLDivElement | null>): void;
    hideKeyboard(): Promise<void>;
    listenKeyboardChanged(onKeyboardChanged: (height: number) => void): void;
    reconcileKeyboard(reason?: string): boolean;
    subscribeKeyboard(onKeyboardChanged: (height: number) => void): () => void;
    unlistenKeyboardChanged(): void;
    vibrate(type?: "heavy" | "light" | "medium" | number): Promise<void>;
    getScrollTop(): number;
    setScrollTop(scrollTop: number): void;
}

export type DevicePlatform = "android" | "ios" | "web" | (string & {});

export interface Dictionary {
    [key: string]: {
        [key: string]: unknown;
    };
}

export declare const Err: RuntimeErr;

export interface ErrPayload extends ErrRestoreOption {
    error: string;
    data?: Record<string, unknown>;
}

/** @internal */
export declare class FieldFocus {
    static focus(name: string, option?: FieldFocusOption): boolean;
    static find(name: string): HTMLElement | null;
}

export interface FieldFocusOption {
    caret?: "all" | "end" | "keep" | "start";
    preventScroll?: boolean;
    within?: number;
}

export type Font = ReactFont;

export interface FrameContentViewportState {
    top: number;
    bottom: number;
    height: number;
}

/** @internal */
export type FrameLayer = "bottomChrome" | "keyboard" | "overlay" | "page" | "topChrome";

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

export type FramePlatformProfile = "android" | "ios" | "mobileWeb" | "web";

export type FrameSlotBucket = "active" | "pending";

export interface FrameSlotRegistration {
    scope?: FrameSlotScope;
    type: FrameSlotType;
    role?: FrameSlotRole;
    contentAnchor?: "bottom";
    height?: number;
    estimatedHeight?: number;
    source?: "bottomInset" | "bottomTab" | "navbar" | "topInset" | (string & {});
    cache?: boolean;
}

export type FrameSlotRole = "bottomChrome" | "keyboardAccessory" | "topChrome";

export type FrameSlotScope = "layout" | "page";

export type FrameSlotType = "bottomInset" | "topInset";

/** @internal */
export interface FrameSnapshot {
    location: Location;
    pageState: PageState;
    viewport: FrameViewportState;
    frameSlots: FrameSlotRegistration[];
    measuredAt: number;
}

export interface FrameViewportState {
    width: number;
    height: number;
    visualWidth: number;
    visualHeight: number;
    visualOffsetTop: number;
}

export type GenerateHead = (props: PageProps) => PromiseOrObject<Head | null | undefined>;

/** @internal */
export interface GetOption {
    unauthorize: string;
}

export type Head = ReactNode;

/** @internal */
export type HeadProps = PageProps;

export interface History {
    type: "back" | "forward" | "initial";
    locations: Location[];
    scrollMap: Map<string, number>;
    idxMap: Map<string, number>;
    cachedLocationMap: Map<string, Location>;
    idx: number;
    dormant?: Set<string>;
    account?: CsrStackAccount;
}

export declare class Href {
    static isExternal(href: string): boolean;
    static hasWebScheme(href: string): boolean;
    static leavesOrigin(href: string, base: string | undefined): boolean;
    static toExternalUrl(href: string, base: string): string;
    static split(href: string): {
        pathname: string;
        search: string;
        hash: string;
    };
}

/** @internal */
export declare const IOS_KEYBOARD_ANIMATION_EASING = "cubic-bezier(0.38, 0.7, 0.125, 1)";

export type InsetBreakpoint = "base" | TailwindBreakpoint;

export declare const Inter: (_data: unknown) => null;

export interface KeyboardAccessoryFrameState {
    top: number;
    bottom: number;
    height: number;
    visible: boolean;
    slotHeight: number;
}

export interface KeyboardFrameState {
    height: number;
    offset: number;
    visible: boolean;
    sticky: boolean;
    frozen?: boolean;
    source?: "fallback" | "native" | "visualViewport";
    animationDuration?: number;
    animationEasing?: string;
    avoidsContent?: boolean;
}

export declare class LayoutDefinition<Args extends RouteArgsShape = Record<never, never>> extends RouteDefinition<Args, LayoutExtra> {
    readonly kind: RouteKind;
    param<Name extends string, Type extends RouteArgType>(name: Name, type: Type, option?: RouteArgOption): LayoutDefinition<Args & {
        [Key in Name]: RouteArgValue<Type>;
    }>;
    search<Name extends string, Type extends RouteSearchType>(name: Name, type: Type, option?: RouteArgOption): LayoutDefinition<Args & {
        [Key in Name]?: RouteArgValue<Type>;
    }>;
    breakpoint<Name extends TailwindBreakpoint>(name: Name): LayoutDefinition<Args & {
        [Key in Name]: boolean;
    }>;
    notFound(render: LayoutNotFoundRender): this;
    error(render: LayoutErrorRender): this;
    protected extendModule(module: PageModule & LayoutModule): PageModule & LayoutModule;
}

export interface LayoutErrorProps extends LayoutNotFoundProps {
    error?: unknown;
    digest?: string;
}

export type LayoutErrorRender = (props: LayoutErrorProps) => PromiseOrObject<ReactNode>;

export interface LayoutExtra {
    children: ReactNode;
}

/** @internal */
export interface LayoutFallbackRoute {
    path: string;
    pathSegments: string[];
    renderRootLayouts: RouteRender[];
    renderLayouts: RouteRender[];
}

export interface LayoutLoadingProps extends PageLoadingProps {
    children: ReactNode;
}

export type LayoutLoadingRender = (props: LayoutLoadingProps) => PromiseOrObject<ReactNode>;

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

export interface LayoutNotFoundProps extends PageProps {
    pathname: string;
}

export type LayoutNotFoundRender = (props: LayoutNotFoundProps) => PromiseOrObject<ReactNode>;

export interface LayoutProps extends PageProps {
    children: ReactNode;
}

export type LayoutRender = (props: LayoutProps) => PromiseOrObject<ReactNode>;

export interface Location {
    href: string;
    pathname: string;
    search: string;
    params: {
        [key: string]: string;
    };
    searchParams: {
        [key: string]: string | string[];
    };
    pathRoute: PathRoute;
    hash: string;
    entryId?: string;
}

/** @internal */
export interface LocationState {
    location: Location;
    prevLocation: Location | null;
    pendingLocation?: Location | null;
    navigationIntent?: NavigationIntent | null;
    phase: CsrNavigationPhase;
}

export interface MenuItem {
    icon?: ReactNode;
    title: ReactNode | string;
    href: string;
    hide?: "mobile" | "pc";
    children?: MenuItem[];
    onClick?: () => void;
}

export interface ModelDashboardProps<Summary> {
    className?: string;
    summary: Summary;
    queryMap?: {
        [column: string]: QuerySetting;
    };
    columns?: (keyof Summary)[];
    hidePresents?: boolean;
    slice?: SliceMeta;
}

export interface ModelEditProps {
    slice?: SliceMeta;
}

export interface ModelInsightProps<Insight = BaseInsight> {
    className?: string;
    insight: Insight;
    slice?: SliceMeta;
}

export type ModelProps<T extends string, L extends {
    id: string;
}> = {
    [key in T]: L;
} & {
    className?: string;
    slice?: SliceMeta;
    onClick?: (model: L) => unknown;
    actions?: DataAction[];
    columns?: DataColumn<L>[];
    href?: string;
};

export interface ModelViewProps {
    id?: string;
    slice?: SliceMeta;
}

export interface ModelsProps<M extends {
    id: string;
}> {
    className?: string;
    slice?: SliceMeta;
    query?: QuerySetting;
    init?: FetchInitForm<any, any>;
    onClickItem?: (model: M) => unknown;
}

export declare const Nanum_Gothic_Coding: (_data: unknown) => null;

export type NavbarMotion = "crossfade" | "page";

export interface NavigationAttempt {
    kind: NavigationKind;
    isBack: boolean;
    from: string;
    to: null | string;
}

export type NavigationGuard = (navigation: NavigationAttempt) => Promise<boolean> | boolean;

export interface NavigationIntent {
    id: number;
    kind: CsrNavigationKind;
    from: Location;
    to: Location;
    scrollTop: number;
    scrollToTop?: boolean;
    createdAt: number;
}

export type NavigationKind = "back" | "pop" | "push" | "replace";

export declare class NavigationRefused extends AkanError<"navigationRefused"> {
    constructor(navigation: NavigationAttempt);
}

export declare const Noto_Sans_KR: (_data: unknown) => null;

export type PageActivity = "current" | "hidden" | "pending" | "prev";

/** @internal */
export interface PageActivityState {
    activity: PageActivity;
    focused: boolean;
}

/** @internal */
export declare const PageAddress: ({ address, children }: {
    address: string;
    children: ReactNode;
}) => import("react").JSX.Element;

export interface PageCacheConfig {
    ttl?: number;
    tags?: readonly string[];
}

export interface PageConfig {
    transition?: ResponsiveValue<TransitionType> | TransitionType;
    previousPageStays?: "untilDrawn" | number;
    safeArea?: PageSafeAreaConfig;
    topInset?: ResponsiveInset | boolean | number;
    bottomInset?: ResponsiveInset | boolean | number;
    overlay?: PageOverlayConfig;
    navbarMotion?: NavbarMotion;
    gesture?: boolean;
    cache?: boolean;
    remount?: boolean;
    keep?: boolean;
    ssr?: SsrRenderMode;
    rscPatchHeadSafe?: boolean;
    prefetch?: boolean;
    canonicalQuery?: boolean;
    pageCache?: PageCacheConfig;
    stackOn?: string;
    topSafeAreaColor?: string;
    bottomSafeAreaColor?: string;
    devOnly?: boolean;
}

export declare class PageDefinition<Args extends RouteArgsShape = Record<never, never>, Apps extends RouteArgsShape = Record<never, never>> extends RouteDefinition<Args> {
    static readonly promptName: RegExp;
    static readonly commaSeparated = "Comma-separated list.";
    readonly kind: "page";
    param<Name extends string, Type extends RouteArgType>(name: Name & FreeName<Name, Apps>, type: Type, option?: RouteArgOption): PageDefinition<Args & {
        [Key in Name]: RouteArgValue<Type>;
    }, Apps>;
    search<Name extends string, Type extends RouteSearchType>(name: Name & FreeName<Name, Apps>, type: Type, option?: RouteArgOption): PageDefinition<Args & {
        [Key in Name]?: RouteArgValue<Type>;
    }, Apps>;
    breakpoint<Name extends TailwindBreakpoint>(name: Name & FreeName<Name, Apps>): PageDefinition<Args & {
        [Key in Name]: boolean;
    }, Apps>;
    prompt(name: string, description: string): this;
    app<Name extends string>(name: Name & FreeName<Name, Args & Apps>, description: string, load: (args: RouteBaseArgs & Args) => PromiseOrObject<ReactNode>, option?: {
        static?: boolean;
    }): PageDefinition<Args, Apps & {
        [Key in Name]: ReactNode;
    }>;
    render(render: (args: RouteBaseArgs & Args & Apps) => PromiseOrObject<ReactNode>): this;
    get promptMeta(): RoutePromptMeta | undefined;
    get appMetas(): RoutePromptMeta[];
    loadApp(name: string, args: RouteBaseArgs & Args): Promise<ReactNode>;
    protected declare(arg: RouteArgInfo): void;
    protected renderArgsOf(args: RouteBaseArgs & Args): PromiseOrObject<RouteBaseArgs & Args>;
}

export interface PageLoadingProps {
    params: {
        [key: string]: string;
    };
}

export type PageLoadingRender = (props: PageLoadingProps) => PromiseOrObject<ReactNode>;

export interface PageModule {
    default?: PageRender;
    pageConfig?: PageConfig;
    head?: Head;
    generateHead?: GenerateHead;
    Loading?: PageLoadingRender;
    guard?: RouteGuard;
}

export interface PageNotices {
    newVersion?: "always" | "never" | "whenTyped";
    lineLost?: boolean;
    unattended?: boolean;
}

export type PageOverlayConfig = "bottom" | "top" | boolean;

export interface PageProps {
    params: {
        [key: string]: string;
    };
    searchParams: {
        [key: string]: string | string[];
    };
}

export type PageRender = (props: PageProps) => PromiseOrObject<ReactNode>;

export type PageSafeAreaConfig = "bottom" | "top" | boolean | {
    top?: boolean;
    bottom?: boolean;
    android?: "auto" | "edge-to-edge" | "none";
};

export type PageState = CsrState & {
    topInset: number;
    bottomInset: number;
};

export interface PageTransition {
    containerStyle: TransitionStyle;
    contentStyle: TransitionStyle;
}

export interface PathContextType {
    pageType: CsrPageType;
    pageKey?: string;
    location: Location;
    followsRouter?: boolean;
    prefix?: string;
    gestureEnabled: boolean;
    setGestureEnabled: (enabled: boolean) => void;
    registerFrameSlot: (slot: FrameSlotRegistration) => () => void;
}

export interface PathRoute {
    path: string;
    pathSegments: string[];
    notFound?: true;
    shadowedBy?: string[];
    renderPage: RouteRender;
    pageState: PageState;
    pageConfigChain?: PageConfig[];
    explicitPageConfigKeys?: Partial<Record<keyof PageConfig, boolean>>;
    renderRootLayouts: RouteRender[];
    renderLayouts: RouteRender[];
    resolveHead?: ResolveHead;
    resolveLayoutsHead?: ResolveHead;
}

export interface PendingLocation {
    href: string;
    pathname: string;
    path: string;
    searchParams: Record<string, string | string[]>;
}

export type PrefetchPriority = "high" | "low";

export interface ReactFont {
    name: string;
    default?: boolean;
    paths: ReactFontPath[];
    styles?: ReactFontStyle[];
    display?: ReactFontDisplay;
    preload?: boolean;
    fallbacks?: string[];
    fallbackName?: string;
    subsets?: ReactFontSubset[];
    subsetText?: string;
    subsetFiles?: string[];
    split?: "auto";
    subset?: false;
    category?: ReactFontCategory;
    variable?: string;
    className?: string;
    declarations?: ReactFontDeclaration[];
    adjustFontFallback?: boolean;
    optimize?: boolean;
}

export type ReactFontCategory = "display" | "monospace" | "sans-serif" | "serif";

export interface ReactFontDeclaration {
    prop: string;
    value: string;
}

export type ReactFontDisplay = "auto" | "block" | "fallback" | "optional" | "swap";

/** @internal */
export interface ReactFontFace {
    font: ReactFont;
    path: ReactFontPath;
    src: string;
    weight: number | string;
    style: ReactFontStyle;
    optimizedSrc: string;
}

export interface ReactFontPath {
    src: string;
    weight: number | string;
    style?: ReactFontStyle;
    preload?: boolean;
    declarations?: ReactFontDeclaration[];
}

export type ReactFontStyle = "italic" | "normal" | "oblique";

export type ReactFontSubset = "auto" | "ks-x-1001" | "latin" | "latin-ext" | (string & {});

export type RedirectMethod = "push" | "replace";

export interface RedirectOptions {
    method?: RedirectMethod;
    status?: RedirectStatus;
    external?: boolean;
}

export type RedirectStatus = 303 | 307 | 308;

export interface RefreshOptions {
    scope?: "all" | "page";
}

export type ResolveHead = (props: PageProps) => PromiseOrObject<ResolveHeadResult>;

export type ResolveHeadResult = Head | ResolvedHead | null | undefined;

/** @internal */
export interface ResolvePageStateOptions {
    configChain?: PageConfig[];
    path: string;
    basePath?: string;
    platform: DevicePlatform;
    deviceSafeArea: SafeAreaInsets;
    cssSafeArea?: SafeAreaInsets;
    width?: number;
}

export interface ResolveRouteModuleOption {
    kind?: "layout" | "overrides" | "page";
    pattern?: string;
}

export interface ResolvedHead {
    node: Head | null | undefined;
    headSnapshot?: AkanHeadSnapshotV1;
}

export interface ResolvedRouteModule {
    module: RouteModule;
    definition?: RouteDefinition;
}

export type ResponsiveInset = ResponsiveValue<number>;

export interface ResponsiveValue<Value> extends Partial<{
    [name in TailwindBreakpoint]: Value;
}> {
    base: Value;
}

export declare const Roboto: (_data: unknown) => null;

export declare class RootLayoutDefinition<Args extends RouteArgsShape = Record<never, never>> extends LayoutDefinition<Args> {
    readonly kind: RouteKind;
    fonts(fonts: ReactFont[]): this;
    manifest(manifest: WebAppManifest): this;
    theme(theme: string): this;
    reconnect(on?: boolean): this;
    wsConnect(on?: boolean): this;
    notices(notices: PageNotices): this;
    layoutStyle(style: "mobile" | "web"): this;
    viewport(viewport: RouteViewport): this;
    protected extendModule(module: PageModule & LayoutModule): PageModule & LayoutModule;
}

export interface RootLayoutProps {
    children: ReactNode;
    params: {
        lang: "en" | "ko" | (string & {});
    };
}

export interface Route {
    PageConfig?: PageConfig;
    pageConfig?: PageConfig;
    layoutPageConfig?: PageConfig;
    path: string;
    renderPage?: RouteRender;
    renderLayout?: RouteRender;
    isRootLayout?: boolean;
    renderOverrides?: RouteRender;
    pageIncludesOwnLayout?: boolean;
    loader?: () => unknown;
    pageState?: PageState;
    pageConfigChain?: PageConfig[];
    explicitPageConfigKeys?: Partial<Record<keyof PageConfig, boolean>>;
    children: Map<string, Route>;
}

export declare class RouteArgError extends AkanError<"routeArgInvalid"> {
    readonly arg: RouteArgInfo;
    constructor(arg: RouteArgInfo, message: string);
}

export interface RouteArgInfo {
    kind: "breakpoint" | "param" | "search";
    name: string;
    type: RouteArgType;
    list: boolean;
    desc?: string;
}

export interface RouteArgInput {
    params: Record<string, string>;
    searchParams: Record<string, string | string[]>;
}

export interface RouteArgOption {
    desc?: string;
}

export declare class RouteArgPending extends AkanError<"routeArgPending"> {
    readonly digest = "AKAN_ROUTE_ARG_PENDING";
    constructor(name: string);
}

export interface RouteArgResolveOption {
    strict?: boolean;
}

export type RouteArgType = ParamFieldType;

export type RouteArgValue<T> = T extends [
    infer Item
] ? FieldToValue<Item>[] : FieldToValue<T>;

export type RouteArgsShape = Record<string, unknown>;

export interface RouteBaseArgs {
    lang: string;
}

export declare abstract class RouteDefinition<Args extends RouteArgsShape = Record<never, never>, Extra extends object = Record<never, never>> {
    readonly [routeDefinitionMarker] = true;
    abstract readonly kind: RouteKind;
    readonly args: RouteArgInfo[];
    config(config: PageConfig): this;
    head(head: HeadStage<RouteBaseArgs & Args>): this;
    guard(guard: (args: RouteBaseArgs & Args, request: RouteGuardRequest) => Promise<void> | void): this;
    loading(render: (args: RouteBaseArgs & Args & Extra) => PromiseOrObject<ReactNode>, { atPress }?: RouteLoadingOption): this;
    render(render: (args: RouteBaseArgs & Args & Extra) => PromiseOrObject<ReactNode>): this;
    get pageConfig(): PageConfig | undefined;
    protected declare(arg: RouteArgInfo): void;
    resolveArgs(input: RouteArgInput, { strict }?: RouteArgResolveOption): Record<string, unknown>;
    assertPattern(pattern: string, key: string): void;
    toRouteModule(): PageModule & LayoutModule;
    protected extendModule(module: PageModule & LayoutModule): PageModule & LayoutModule;
    protected renderArgsOf(args: RouteBaseArgs & Args & Extra): PromiseOrObject<RouteBaseArgs & Args & Extra>;
    static renderArgsKey(render: unknown, props: {
        params: Record<string, string>;
        searchParams?: Record<string, string | string[]>;
    }, { isPage, paramNames }: {
        isPage: boolean;
        paramNames?: string[];
    }): string;
    static carryArgs(wrapper: object, render: unknown): void;
}

export type RouteGuard = (props: RouteGuardProps) => Promise<void>;

export interface RouteGuardProps {
    params: Record<string, string>;
    searchParams: Record<string, string | string[]>;
    listing?: boolean;
    path?: string;
}

export interface RouteGuardRequest {
    path?: string;
}

export declare class RouteGuards {
    static run(renders: (RouteRender | undefined)[], props: RouteGuardProps): Promise<void>;
    static refusedAt(error: unknown): number | undefined;
    static admits(renders: (RouteRender | undefined)[], props: RouteGuardProps): Promise<boolean>;
    static refusalOf(error: unknown): unknown;
    static isArgPending(error: unknown): boolean;
    static compose(...guards: (RouteGuard | undefined)[]): RouteGuard | undefined;
}

/** @internal */
export interface RouteGuide {
    pathSegment: string;
    pathRoute?: PathRoute;
    notFoundRouteOf?: (pathname: string) => PathRoute;
    children: {
        [key: string]: RouteGuide;
    };
}

export declare class RouteHead {
    static merge(levels: ResolveHeadResult[]): ResolveHeadResult;
    static mergePage(layouts: ResolveHeadResult, page: ResolveHeadResult): ResolveHeadResult;
    static snapshotOf(head: ResolveHeadResult): AkanHeadSnapshotV1 | undefined;
    static childrenOf(head: ResolveHeadResult): ReactNode[];
    static split(node: ReactNode): {
        tags: ReactNode[];
        rest: ReactNode;
    };
    static namesAlternates(head: ResolveHeadResult): boolean;
    static lacksTitle(head: ResolveHeadResult): boolean;
    static isNoindex(head: ResolveHeadResult): boolean;
    static noindexOver(node: ReactNode): ReactElement;
    static keyOf(tag: string, props: TagProps): null | string;
    static mergeNodes(nodes: ReactNode[]): ReactNode;
    static mergeSnapshots(levels: AkanHeadSnapshotNode[][]): AkanHeadSnapshotV1;
}

export type RouteKind = "layout" | "page" | "rootLayout";

export interface RouteLoadingOption {
    atPress?: boolean | {
        delayMs: number;
    };
}

export interface RouteManifest {
    routes: string[];
    stackOn?: {
        [route: string]: string;
    };
}

export type RouteModule = LayoutModule | PageModule;

export type RouteModuleSource = RouteModule | {
    default: RouteDefinition;
};

export interface RouteOptions {
    scrollToTop?: boolean;
    shallow?: boolean;
    external?: boolean;
}

export interface RoutePromptArgument {
    name: string;
    description?: string;
    required: boolean;
}

export interface RoutePromptMeta {
    name: string;
    description: string;
    arguments: RoutePromptArgument[];
    static?: boolean;
}

export interface RouteRender {
    render: LayoutRender | PageRender;
    isAsync?: boolean;
    kind?: "layout" | "page";
    keep?: boolean;
    paramNames?: string[];
    Loading?: LayoutLoadingRender | PageLoadingRender;
    resolveLoading?: () => Promise<void> | void;
    NotFound?: LayoutNotFoundRender;
    Error?: LayoutErrorRender;
    resolveNotFound?: () => PromiseOrObject<LayoutNotFoundRender | undefined>;
    resolveError?: () => PromiseOrObject<LayoutErrorRender | undefined>;
    resolveHead?: ResolveHead;
    checkArgs?: (props: PageProps) => Promise<void>;
    guard?: RouteGuard;
    getPageConfig?: () => PromiseOrObject<PageConfig | undefined>;
    getLayoutPageConfig?: () => PromiseOrObject<PageConfig | undefined>;
    getLayoutTheme?: () => PromiseOrObject<string | undefined>;
    getLayoutViewport?: () => PromiseOrObject<RouteViewport | undefined>;
    getLayoutManifest?: () => PromiseOrObject<WebAppManifest | undefined>;
    getRouteDefinition?: () => PromiseOrObject<RouteDefinition | undefined>;
    getSearchNames?: () => PromiseOrObject<string[]>;
    getBreakpointWatch?: () => PromiseOrObject<null | {
        drawn: Partial<Record<TailwindBreakpoint, boolean>>;
        scope: "all" | "page";
    }>;
    getParamNames?: () => PromiseOrObject<string[]>;
}

export type RouteSearchType = RouteArgType | [
    RouteArgType
];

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
    onBack: RefObject<{
        [K in TransitionType]?: () => Promise<void>;
    }>;
    router: RouterInstance;
    pathRoutes: PathRoute[];
    registerFrameSlot: (path: string, slot: FrameSlotRegistration, bucket?: FrameSlotBucket) => () => void;
    frameLayout: FrameLayoutState;
}

export interface RouteViewport {
    fitCover?: boolean;
    interactiveWidget?: "overlays-content" | "resizes-content" | "resizes-visual";
    themeColor?: string | {
        [theme: string]: string;
    };
}

export interface RouterInstance {
    push: (href: string, routeOptions?: RouteOptions) => Promise<void> | void;
    replace: (href: string, routeOptions?: RouteOptions) => Promise<void> | void;
    back: (routeOptions?: RouteOptions) => Promise<void> | void;
    refresh: (options?: RefreshOptions) => void;
    canGoBack?: () => boolean;
    prefetch?: (href: string, priority?: PrefetchPriority) => (() => void) | void;
    noteMove?: (options?: RouteOptions) => void;
    shownHref?: () => string;
    laysUnder?: boolean;
    makeRedirect?: (href: string, options: RouteOptions, make: () => void) => void;
}

/** @internal */
export interface RouterProps {
    push: (path: string) => void;
    replace: (path: string) => void;
    refresh: () => void;
    back: () => Promise<void> | void;
}

/** @internal */
export type SafeAreaInsets = {
    top: number;
    bottom: number;
};

export interface SafeAreaTransition {
    containerStyle: TransitionStyle;
}

/** @internal */
export declare class ScreenBreakpoint {
    static readonly cookie = "akan-breakpoint";
    static readonly names: readonly InsetBreakpoint[];
    static current(): InsetBreakpoint;
    static matches(name: TailwindBreakpoint): boolean;
    static drawnOf(render: unknown): Partial<Record<TailwindBreakpoint, boolean>> | null;
    static redraw(scope: RedrawScope, refresh: (options: RefreshOptions) => void): void;
}

export interface SetServerOriginOption {
    jwt?: null | string;
    sessionEnded?: boolean;
    href?: string;
    persist?: boolean;
}

export interface ShellMessage {
    type: "error" | "info" | "loading" | "success" | "warning";
    content: string;
    duration: number;
    key: string;
}

/** @internal */
export declare class ShellState {
    static readonly keys: readonly [
        "path",
        "pathname",
        "params",
        "searchParams",
        "theme",
        "uiOperation",
        "messages",
        "keyboardHeight",
        "pageState"
    ];
    static initial(): ShellStateValue;
    static get(): ShellStateValue;
    static set(patch: Partial<ShellStateValue>): void;
    static subscribe(listener: () => void): () => void;
    static use<Key extends keyof ShellStateValue>(key: Key): ShellStateValue[Key];
    static useSelect<Value>(pick: (state: ShellStateValue) => Value): Value;
    static messagesWith(messages: ShellMessage[], sent: UntimedMessage): ShellMessage[];
    static showMessage(message: Omit<Partial<ShellMessage>, "content"> & {
        content: string | string[];
    }): void;
    static hideMessage(key: string): void;
    static mount(): () => void;
    static onMount(listener: () => void): () => void;
}

/** @internal */
export interface ShellStateValue {
    path: string;
    pathname: string;
    params: {
        [key: string]: string;
    };
    searchParams: {
        [key: string]: string | string[];
    };
    theme: string;
    uiOperation: "idle" | "loading" | "sleep";
    messages: ShellMessage[];
    keyboardHeight: number;
    pageState: PageState;
}

export type SsrRenderMode = "block" | "static" | "stream";

export type TailwindBreakpoint = (typeof insetBreakpoints)[number][0];

/** @internal */
export interface ThemeColorTag {
    content: string;
    media?: string;
}

export declare const Toast: ({ root, duration }?: ToastProps) => {
    (target: unknown, key: string | symbol, descriptor: PropertyDescriptor): PropertyDescriptor;
    <T extends (...args: never[]) => unknown>(method: T, context: ClassMethodDecoratorContext): T;
};

export interface TransMessageOption {
    key?: string;
    duration?: number;
    data?: Record<string, unknown>;
}

/** @internal */
export interface TransitionAction {
    type: "bottomChrome" | "keyboard" | "page" | "safeArea" | "topChrome" | (string & {});
    run: (ctx: TransitionActionContext) => Promise<void> | void;
}

/** @internal */
export interface TransitionActionContext {
    plan: TransitionPlan;
}

/** @internal */
export interface TransitionPlan {
    id: number;
    intent: NavigationIntent;
    type: TransitionType;
    direction: "back" | "forward";
    fromFrame: FrameSnapshot;
    toFrame: FrameSnapshot;
    actions: TransitionAction[];
    duration: number;
}

export type TransitionStyle = AnimatedDivProps["style"];

export type TransitionType = (typeof transitionTypes)[number];

export declare class Translator {
    constructor(dictionary: Record<string, Record<string, Record<string, unknown>>>);
    hasDictionary(lang: string): boolean;
    static hasLocale(lang: string): boolean;
    static setActiveLocale(lang: string | undefined): void;
    static getActiveLocale(): string | undefined;
    static setActivePath(path: string | undefined): void;
    static getActivePath(): string | undefined;
    static renderAt<T>(path: string | undefined, render: () => T): T;
    static getRenderPath(): string | undefined;
    static markHydrated(): void;
    static translateByLocale(lang: string, key: string, param?: TextData): string;
    static ready(lang: string, key: string): Promise<boolean> | null;
    static fillFromDefault(allDictionary: AllDictionary, lang: string, defaultLocale: string): Dictionary;
    static seed(lang: string, dict: Dictionary | undefined): void;
    static replace(lang: string, dict: Dictionary | undefined): void;
    translate(lang: string, key: string, param?: TextData): string;
    getDictionary(lang: string): Promise<Dictionary>;
}

export type UseCsrTransition = CsrTransitionStyles & {
    pageBind: (...args: unknown[]) => ReactDOMAttributes;
    pageClassName: string;
    transDirection: "horizontal" | "none" | "vertical";
    transUnitRange: number[];
    transUnit: SpringValue<number>;
    transPercent: Interpolation<number>;
    transProgress: Interpolation<number>;
};

export interface UserMenuItem {
    title: ReactNode | string;
    icon?: ReactNode;
    path: string;
    query?: Record<string, unknown>;
    children?: UserMenuItem[];
    onClick?: () => void;
}

/** @internal */
export declare class ViewportMeta {
    static content(viewport: RouteViewport | undefined, { native }?: {
        native?: boolean;
    }): string;
    static themeColors(viewport: RouteViewport | undefined, theme?: string): ThemeColorTag[];
    static themeColorNodes(viewport: RouteViewport | undefined, theme?: string): AkanHeadSnapshotNode[];
    static applyContent(viewport: RouteViewport | undefined, { native }?: {
        native?: boolean;
    }): void;
    static runtimeThemeColor(): null | string;
    static applyThemeColor(viewport: RouteViewport | undefined, theme?: string): null | string;
    static watchThemeColor(apply: () => void): () => void;
}

export interface WebAppManifest {
    name?: string;
    shortName?: string;
    startUrl?: string;
    scope?: string;
    display?: "browser" | "fullscreen" | "minimal-ui" | "standalone" | (string & {});
    displayOverride?: string[];
    orientation?: string;
    themeColor?: string;
    backgroundColor?: string;
    description?: string;
    lang?: string;
    dir?: "auto" | "ltr" | "rtl";
    icons?: WebAppManifestIcon[];
    categories?: string[];
    screenshots?: WebAppManifestIcon[];
    fileHandlers?: WebAppManifestFileHandler[];
    [key: string]: unknown;
}

export interface WebAppManifestIcon {
    src: string;
    sizes?: string;
    type?: string;
    purpose?: string;
    [key: string]: unknown;
}

export declare const authTokenKey: () => string;

export declare const background: (<Handlers extends BackgroundHandlers>(handlers: Handlers) => Handlers) & {
    isSupported: (kind: BackgroundKind) => true;
    left: () => Promise<Partial<Record<BackgroundKind, number>>>;
    run: <Kind extends BackgroundKind>(kind: Kind, event: BackgroundEvent<Kind>) => Promise<{
        outcome: import("@akanjs/native/plugins/background").BackgroundOutcome;
        ms: number;
    }>;
};

/** @internal */
export declare const breakpointAt: (widthPx: number) => InsetBreakpoint;

export declare const breakpointQuery: (name: TailwindBreakpoint, { below }?: {
    below?: boolean;
}) => string;

/** @internal */
export declare const clearRscNavigationCache: () => void;

export declare const clearStoredAuthToken: (origin?: null | string) => Promise<void>;

export declare const cn: (...inputs: ClassNameValue[]) => string;

export declare const cookieJar: () => CookieJar;

export declare const cookies: () => Map<string, CookieEntry>;

export declare const createFont: (_data: unknown) => null;

/** @internal */
export declare const csrContext: import("react").Context<CsrContextType>;

/** @internal */
export declare const csrLocation: CsrLocation;

/** @internal */
export declare function debugFrame(event: string, payload?: DebugPayload): void;

/** @internal */
export declare const defaultPageState: PageState;

export declare const desktopPlatform: () => "linux" | "macos" | "windows" | null;

export declare const fetch: RuntimeFetch;

export declare const focusField: (name: string, option?: FieldFocusOption) => boolean;

/** @internal */
export declare const frameScopeContext: import("react").Context<"kept" | "page">;

export declare const getAccount: <AddData = unknown>() => Account<AddData>;

export declare const getAuthToken: () => string | undefined;

export declare const getCookie: (key: string) => string | undefined;

/** @internal */
export declare const getExplicitPageConfigKeys: (configChain?: PageConfig[]) => Partial<Record<keyof PageConfig, boolean>>;

/** @internal */
export declare const getFontFaces: (font: ReactFont) => ReactFontFace[];

/** @internal */
export declare const getFontFallbackName: (font: ReactFont) => string;

/** @internal */
export declare const getFontStyles: (font: ReactFont) => ReactFontStyle[];

/** @internal */
export declare const getFontVariableName: (font: ReactFont) => string;

export declare const getHeader: (key: string) => string | undefined;

/** @internal */
export declare const getOptimizedFontSrc: (font: ReactFont, path: ReactFontPath) => string;

export declare const getPathInfo: (requestUrl: string, lang: string, prefix: string, localePrefix?: AkanLocalePrefix | undefined) => {
    path: string;
    pathname: string;
    hash: string;
    search: string;
    href: string;
};

export declare const getSessionClaims: () => string | undefined;

export declare const getStoredAuthToken: (origin?: null | string) => Promise<string | undefined>;

/** @internal */
export declare const getWebManifestBasePath: (pathname: string, basePaths: readonly string[], headerBasePath?: null | string) => null | string | undefined;

export declare const headers: () => Map<string, string>;

export declare const initAuth: ({ jwt }?: InitAuthOption) => void;

/** @internal */
export declare const insetAt: (inset: PageConfig["topInset"], width?: number) => number;

export declare const insetBreakpoints: readonly [
    readonly [
        "sm",
        40
    ],
    readonly [
        "md",
        48
    ],
    readonly [
        "lg",
        64
    ],
    readonly [
        "xl",
        80
    ],
    readonly [
        "2xl",
        96
    ]
];

/** @internal */
export declare const insetsByBreakpoint: (inset: PageConfig["topInset"]) => {
    [bp in InsetBreakpoint]: number;
};

/** @internal */
export declare const isClientRuntimeRegistered: () => boolean;

/** @internal */
export declare const isClosingTransition: (transition?: TransitionType) => boolean;

/** @internal */
export declare const isFontOptimizationEnabled: (font: ReactFont) => boolean;

/** @internal */
export declare const isFontPreloadEnabled: (font: ReactFont) => boolean;

export declare const isMcpView: () => boolean;

export declare const isMobileDevice: () => boolean;

export declare const isNativeApp: () => boolean;

export declare const isNativeShell: () => boolean;

/** @internal */
export declare const isNativeTarget: () => boolean;

export declare const isNotFoundView: () => boolean;

/** @internal */
export declare const isPageKeyboardAvoidance: () => boolean;

/** @internal */
export declare const isRedirectMove: (options: RouteOptions | undefined) => boolean;

/** @internal */
export declare const isRouteControl: (error: unknown) => boolean;

export declare const isRouteDefinition: (value: unknown) => value is RouteDefinition;

/** @internal */
export declare const isRscNavigationFromCache: () => boolean;

/** @internal */
export declare const keptPageActivityContext: import("react").Context<PageActivityState>;

/** @internal */
export declare const keptPathContext: import("react").Context<PathContextType>;

export declare const layout: () => LayoutDefinition<Record<never, never>>;

export declare const loadFonts: <T extends ReactFont[]>(fonts: T) => T;

export declare const makePageProto: <Dict extends {
    __Dict_Key__: string;
    __Error_Key__: string;
}, DictKey extends Dict["__Dict_Key__"] = Dict["__Dict_Key__"], ErrorKey extends Dict["__Error_Key__"] = Dict["__Error_Key__"]>(dictionary: {
    [key: string]: {
        [key: string]: Record<string, unknown>;
    };
}) => {
    Err: ErrConstructor<ErrorKey>;
    msg: {
        info: (key: DictKey, option?: TransMessageOption) => void;
        success: (key: DictKey, option?: TransMessageOption) => void;
        error: (key: DictKey | ErrorKey, option?: TransMessageOption) => void;
        warning: (key: DictKey, option?: TransMessageOption) => void;
        loading: (key: DictKey, option?: TransMessageOption) => void;
    };
    usePage: () => {
        path: string;
        l: {
            (key: DictKey, param?: TextData): string;
            _(key: string, param?: TextData): string;
            rich(key: DictKey, param?: TextData): ReactNode;
            trans<Returns extends ReactNode>(translation: Record<"en" | "ko" | (string & {}), Returns>): Returns extends string ? string : Returns;
        };
        lang: string;
    };
};

/** @internal */
export declare const mergePageConfigs: (configChain?: PageConfig[]) => PageConfig;

export declare const msg: RuntimeMsg;

export declare const nativeKeyboardEasing: () => "cubic-bezier(0.2, 0, 0, 1)" | "cubic-bezier(0.38, 0.7, 0.125, 1)";

export declare const nativePlatform: () => "android" | "ios" | null;

/** @internal */
export declare const navigateRsc: (href: string, options?: {
    replace?: boolean;
    scrollToTop?: boolean;
    shallow?: boolean;
}) => Promise<void> | undefined;

export declare const normalizeDeepLinkHref: (href: string, origin?: string) => string;

export declare const openExternalUrl: (url: string) => Promise<void>;

export declare const page: () => PageDefinition<Record<never, never>, Record<never, never>>;

/** @internal */
export declare const pageActivityContext: import("react").Context<PageActivityState>;

/** @internal */
export declare const pageAddressContext: import("react").Context<string | undefined>;

/** @internal */
export declare const pathContext: import("react").Context<PathContextType>;

/** @internal */
export declare const prefetchRsc: (href: string, priority?: PrefetchPriority) => (() => void) | undefined;

/** @internal */
export declare const readCssSafeAreaInsets: () => SafeAreaInsets;

/** @internal */
export declare const refreshRsc: () => Promise<void> | undefined;

export declare const registerClientRuntime: <Runtime>(runtime: Runtime, { scope }?: {
    scope?: RuntimeScope;
}) => Runtime;

export declare const removeCookie: (key: string, options?: {
    path: string;
}) => void;

export declare const resetAuth: ({ sessionEnded }?: ResetAuthOption) => void;

/** @internal */
export declare const resolvePageState: ({ configChain, path, basePath, platform, deviceSafeArea, cssSafeArea, width, }: ResolvePageStateOptions) => PageState;

export declare const resolveRouteModule: (mod: RouteModuleSource, key: string, { kind, pattern }?: ResolveRouteModuleOption) => ResolvedRouteModule & {
    definition: RouteDefinition;
};

export declare const resolveServerUrl: (url: string) => string;

export declare const rootLayout: () => RootLayoutDefinition<Record<never, never>>;

/** @internal */
export declare const routeArgsMarker: unique symbol;

export declare const routeDefinitionMarker: unique symbol;

/** @internal */
export declare const routeLoadingAtPressMarker: unique symbol;

export declare const router: Router;

export declare const scriptHashes: (...hashes: string[]) => void;

export declare const scriptNonce: () => string | undefined;

export declare const secretStorage: {
    getItem: (key: string) => Promise<null | string | undefined>;
    setItem: (key: string, value: string) => Promise<undefined | void>;
    removeItem: (key: string) => Promise<undefined | void>;
};

export declare const serverKeyOf: (key: string, origin?: null | string) => string;

export declare const setAuth: ({ jwt }?: SetAuthOption) => void;

export declare const setCookie: (key: string, value: string, { path, sameSite, secure, maxAge }?: CookieOptions) => void;

export declare const setServerOrigin: (origin: null | string, option?: SetServerOriginOption) => Promise<void>;

export declare const shareTarget: (page: string, { files, maxFiles }?: Partial<ShareTargetFiles>) => {
    action: string;
    method: "GET";
    params: {
        title: "akan-share-title";
        text: "akan-share-text";
        url: "akan-share-url";
    };
} | {
    maxFiles?: number | undefined;
    action: string;
    method: "POST";
    enctype: "multipart/form-data";
    params: {
        files: {
            name: string;
            accept: string[];
        }[];
        title: "akan-share-title";
        text: "akan-share-text";
        url: "akan-share-url";
    };
};

/** @internal */
export declare const sharedContext: <T>(name: string, initial: T) => Context<T>;

export declare const sig: Record<PropertyKey, unknown>;

export declare const storage: {
    getItem: (key: string) => Promise<null | string | undefined>;
    setItem: (key: string, value: string) => Promise<undefined | void>;
    removeItem: (key: string) => Promise<undefined | void>;
};

/** @internal */
export declare const toManifestJson: (value: unknown) => unknown;

export declare const transitionTypes: readonly [
    "none",
    "fade",
    "bottomUp",
    "stack",
    "scaleOut"
];

export declare const useCsr: () => CsrContextType;

export declare const usePage: ClientRuntime["usePage"];

/** @internal */
export declare const usePageActivityState: () => PageActivityState;

export declare const usePathCtx: () => PathContextType;

export declare const usePendingNavigation: () => PendingLocation | null;

/** @internal */
export declare const validatePageConfig: (routeKey: string, config?: PageConfig) => void;

/** @internal */
export declare const valuesByBreakpoint: <Value>(value: ResponsiveValue<Value>) => {
    [bp in InsetBreakpoint]: Value;
};

/** @internal */
export declare const webManifestHref: (basePath?: null | string) => string;
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
interface BackgroundSchedule {
    every: `${number}${"d" | "h" | "m"}`;
    charging?: boolean;
    run: (run: BackgroundRun) => BackgroundResult;
}

interface BreakpointWatchProps {
    drawn: Partial<Record<TailwindBreakpoint, boolean>>;
    scope: NonNullable<RefreshOptions["scope"]>;
}

interface CSRClientRouterOption extends RouterOptions {
    type: "csr";
    router: RouterInstance;
}

interface CookieOptions {
    path?: string;
    sameSite?: "lax" | "none" | "strict";
    secure?: boolean;
    maxAge?: number;
}

type DebugPayload = Record<string, unknown>;

interface DeviceInitOption {
    lang: string;
    info: DeviceInfo;
    topSafeArea: number;
    bottomSafeArea: number;
    native: NativeControls | null;
}

type FreeName<Name extends string, Taken> = Name extends "lang" | keyof Taken ? never : Name;

type HeadStage<Args> = ((args: Args) => PromiseOrObject<Head | null | undefined>) | Head;

interface InitAuthOption {
    jwt?: string;
}

type NativeControls = Pick<NativeModule, "haptics" | "keyboard"> & Partial<Pick<NativeModule, "appState">>;

type NativeModule = typeof import("./native");

type RedrawScope = NonNullable<RefreshOptions["scope"]>;

interface ResetAuthOption {
    sessionEnded?: boolean;
}

declare class Router {
    isInitialized: boolean;
    init(options: CSRClientRouterOption | SsrClientRouterOption | SsrServerRouterOption): void;
    setFrameParentOrigins(origins: "*" | string[]): void;
    postPathChange(change: {
        page: number;
    } | {
        path: string;
        pathname: string;
        hash: string;
    }): void;
    resolveDeepLinkStack(href: string): string[];
    enterDeepLink(href: string, options?: DeepLinkOptions): boolean;
    push(href: string, routeOptions?: RouteOptions): never;
    replace(href: string, routeOptions?: RouteOptions): never;
    prefetch(href: string, { priority }?: {
        priority?: PrefetchPriority;
    }): () => void;
    addNavigationGuard(guard: NavigationGuard): () => void;
    navigation(): Promise<void>;
    canGoBack(): boolean;
    backOrFallback(fallbackHref?: string, routeOptions?: RouteOptions): never;
    backOrReplace(href: string, routeOptions?: RouteOptions): never;
    back(routeOptions?: RouteOptions): never;
    refresh(options?: RefreshOptions): never;
    redirectCount(): number;
    navigationCount(): number;
    redirect(target: string, options?: RedirectOptions): never;
    notFound(): never;
    keepLang(lang: string): Promise<void>;
    setLang(lang: string): never;
    routeOf(pathname: string, lang?: string): string;
    getPath(pathname?: string): string;
    getDestination(): PendingLocation;
    getFullPath(withLang?: boolean): string;
    getPrefix(): string;
    getPrefixedPath(path: string): string;
}

interface RouterOptions {
    prefix?: string;
    lang?: string;
    routeManifest?: RouteManifest | string[];
    indexPath?: string;
}

type RuntimeErr = {
    new (key: string, data?: Record<string, unknown>, option?: Record<string, unknown>): Error;
    BadRequest?: RuntimeErr;
    Conflict?: RuntimeErr;
    Forbidden?: RuntimeErr;
    NotFound?: RuntimeErr;
    Unauthorized?: RuntimeErr;
    fromJSON?: (payload: Record<string, unknown>) => Error;
    [key: string]: unknown;
};

type RuntimeFetch = typeof globalThis.fetch & {
    instance: unknown;
    origin: string;
    serializedSignal: Record<string, unknown>;
    setJwt: (jwt: null | string) => void;
    setOrigin: (origin: string) => void;
    slice: Record<string, SliceMeta>;
    sortKeyMap?: Map<string, string[]>;
    filterQueryMap?: Map<string, {
        [queryKey: string]: SerializedArg[];
    }>;
    ws: RuntimeWs;
    [key: string]: unknown;
};

type RuntimeMsg = {
    info: (key: string, option?: TransMessageOption) => void;
    success: (key: string, option?: TransMessageOption) => void;
    error: (key: string, option?: TransMessageOption) => void;
    warning: (key: string, option?: TransMessageOption) => void;
    loading: (key: string, option?: TransMessageOption) => void;
};

type RuntimePage = {
    path: string;
    l: RuntimeTranslate;
    lang: string;
};

type RuntimeScope = "app" | "lib";

type RuntimeTranslate = ((key: string, param?: TextData) => string) & {
    _: (key: string, param?: TextData) => string;
    rich: (key: string, param?: TextData) => ReactNode;
    trans: <Returns extends ReactNode>(translation: Record<"en" | "ko" | (string & {}), Returns>) => Returns extends string ? string : Returns;
};

type RuntimeWs = {
    connected: boolean;
    state?: "closed" | "connecting" | "gaveUp" | "open";
    connect?: (option?: {
        fresh?: boolean;
    }) => void;
    awaitsRooms?: boolean;
    configure?: (options: {
        onHandshake: () => void;
    }) => unknown;
    on: (event: string, handler: (...args: unknown[]) => void) => void;
    off: (event: string, handler: (...args: unknown[]) => void) => void;
};

interface SetAuthOption {
    jwt?: null | string;
}

interface ShareTargetFiles {
    files: string[];
    maxFiles?: number;
}

interface SsrClientRouterOption extends RouterOptions {
    type: "ssr";
    side: "client";
    router: RouterInstance;
}

interface SsrServerRouterOption extends RouterOptions {
    type: "ssr";
    side: "server";
}

type TagProps = Record<string, unknown>;

interface ToastProps {
    root?: string;
    duration?: number;
}

type UntimedMessage = Omit<ShellMessage, "duration"> & {
    duration?: number;
};

interface WebAppManifestFileHandler {
    action: string;
    accept: {
        [mime: string]: string | string[];
    };
    [key: string]: unknown;
}
```
