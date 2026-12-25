# `akanjs/webkit`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface AskForReviewOptions {
    minDays?: number;
}

export interface BootCsrOptions {
    dictionaries?: Record<string, string>;
    bootReads?: boolean;
}

export type LoginAuth = "admin" | "public" | "user";

export interface LoginForm {
    auth: LoginAuth;
    redirect?: string;
    unauthorize?: string;
    jwt?: null | string;
}

export declare class McpAppBoot {
    static run({ app, page, root, rootOverrides, overrides, basePath }: McpAppBootProps): Promise<void>;
}

export interface McpAppBootProps {
    app: string;
    page: RouteModuleSource;
    root: {
        McpAppRoot?: (props: McpAppRootProps) => ReactNode;
    };
    rootOverrides?: McpAppOverride[];
    overrides?: McpAppOverride[];
    basePath?: string;
}

export declare class McpAppHost {
    static readonly protocolVersion = "2026-01-26";
    static readonly maxHeight = 4000;
    static readonly framePath: "/_akan/app-frame";
    constructor(props: McpAppHostProps);
    receive(data: unknown): void;
    contextChanged(): void;
    dispose(): void;
}

export interface McpAppHostProps {
    post: (message: McpJsonRpcMessage) => void;
    start: () => Promise<Partial<McpToolResult>>;
    callTool: (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<Partial<McpToolResult>>;
    openLink: (url: string) => boolean;
    context: () => McpHostContext;
    onSize?: (height: number) => void;
    name?: string;
    html?: string;
}

export interface McpAppRootProps {
    params: {
        lang: string;
    };
    path: string;
    children: ReactNode;
}

export interface McpHostContext {
    theme?: "dark" | "light";
    displayMode?: "fullscreen" | "inline" | "pip";
    locale?: string;
    timeZone?: string;
    containerDimensions?: {
        width?: number;
        height?: number;
        maxWidth?: number;
        maxHeight?: number;
    };
    styles?: {
        variables?: Record<string, string | undefined>;
    };
}

export interface PasskeyAnswer<Response> {
    id: string;
    rawId: string;
    type: string;
    clientExtensionResults: AuthenticationExtensionsClientOutputs;
    response: Response;
}

export type PasskeyAssertion = PasskeyAnswer<{
    clientDataJSON: string;
    authenticatorData: string;
    signature: string;
    userHandle: null | string;
}>;

export type PasskeyCreation = PasskeyAnswer<{
    clientDataJSON: string;
    attestationObject: string;
    transports: string[];
}>;

export interface ScreenScopeItem {
    id: string;
    label?: string;
}

export interface StoreReviewOptions {
    appStoreId?: string;
    ask?: () => Promise<unknown>;
}

export interface UseIncoming {
    items: IncomingItem[];
    receiving: number;
    ready: boolean;
    done: (id: string) => Promise<void>;
}

export interface VisualViewportFrame {
    keyboardHeight: number;
    height: number;
    offsetTop: number;
}

export declare const bootCsr: (context: CsrRouteContext, { dictionaries, bootReads }?: BootCsrOptions) => Promise<void>;

export declare const createRobotPage: (clientHttpUri: string, config?: {
    rules: {
        userAgent: string;
        allow: string;
        disallow: string;
    };
    sitemap: string;
}) => {
    rules: {
        userAgent: string;
        allow: string;
        disallow: string;
    };
    sitemap: string;
};

export declare const createSitemapPage: (clientHttpUri: string, paths: string[]) => {
    url: string;
    lastModified: Date;
}[];

/** @internal */
export declare const isPageKeyboardAvoidance: () => boolean;

export declare const lazy: <Loaded>(loader: () => Promise<Loaded>, option?: LazyOption) => LoadedOf<Loaded> & LazyPreload;

export declare const mergeRefs: <T>(...refs: (Ref<T> | undefined)[]) => RefCallback<T>;

export declare const needsBrowser: () => void;

export declare const replacePages: (context: CsrRouteContext) => Promise<boolean>;

export declare const useBodyScrollLock: (active: boolean) => void;

export declare const useCamera: ({ promptLabels, restoreKey }?: UseCameraOptions) => {
    permissions: {
        camera: PermissionState;
    };
    restored: RestoredCall | null;
    getPhoto: (src?: "camera" | "photos" | "prompt") => Promise<undefined | {
        dataUrl: string;
    }>;
    pickImage: ({ limit }?: {
        limit?: number;
    }) => Promise<undefined | {
        dataUrl: string;
    }[]>;
    checkPermission: () => Promise<"denied" | "granted" | "prompt" | "prompt-with-rationale">;
};

export declare const useDebounce: <Args extends unknown[], Return>(callback: (...args: Args) => Return, wait?: number) => (...args: Args) => void;

export declare const useElementSize: <T extends Element = HTMLElement>() => {
    ref: (node: T | null) => void;
    width: number;
    height: number;
};

export declare const useEscapeKey: (active: boolean, onEscape: () => void, { back }?: {
    back?: boolean;
}) => void;

export declare const useFetch: <Return>(fnOrPromise: Promise<Return> | Return, { onError, keepPrevious, }?: {
    onError?: (err: string) => void;
    keepPrevious?: boolean;
}) => {
    fulfilled: boolean;
    value: Return | null;
};

export declare const useFetchFn: <Return>(factory: () => Promise<Return> | Return, deps?: unknown[], options?: {
    onError?: (err: string) => void;
}) => {
    fulfilled: boolean;
    value: Return | null;
};

export declare const useGeoLocation: () => {
    checkPermission: () => Promise<import("@akanjs/native/plugins/geolocation").LocationPermission>;
    getPosition: (options?: {
        enableHighAccuracy?: boolean;
    }) => Promise<import("@akanjs/native/plugins/geolocation").Position | undefined>;
};

export declare const useIncoming: () => UseIncoming;

export declare const useInterval: (callback: (() => Promise<void>) | (() => void), delay: number) => import("react").RefObject<(() => Promise<void>) | (() => void) | null>;

export declare const useMergedRef: <T>(...refs: (Ref<T> | undefined)[]) => RefCallback<T>;

export declare const useNavigationGuard: (guard: NavigationGuard) => void;

export declare const usePageActivity: () => import("akanjs/client").PageActivity;

export declare const usePageFocusEffect: (effect: EffectCallback, deps: DependencyList) => void;

export declare const usePageLocation: () => {
    pathname: string;
    params: {
        [key: string]: string;
    };
    searchParams: import("akanjs/store").BaseSearchParamsState;
};

export declare const usePageTool: ({ name, model, page, lastPage, total, onSelect }: PageToolOptions) => (args_0: number) => Promise<void>;

export declare const usePasskey: () => {
    isSupported: boolean;
    create: (options: PublicKeyCredentialCreationOptionsJSON) => Promise<import("./PasskeyCeremony").PasskeyCreation | null>;
    get: (options: PublicKeyCredentialRequestOptionsJSON, { autofill }?: {
        autofill?: boolean | undefined;
    }) => Promise<import("./PasskeyCeremony").PasskeyAssertion | null>;
};

export declare const useScreenScope: ({ id, kind, label, items }: ScreenScopeOptions) => string;

export declare const useStoreReview: ({ appStoreId, ask }?: StoreReviewOptions) => {
    askForReview: ({ minDays }?: AskForReviewOptions) => Promise<{
        asked: boolean;
    }>;
    openStorePage: () => Promise<{
        opened: boolean;
    }>;
    canOpenStorePage: boolean;
};

export declare const useThrottle: <Args extends unknown[], Return>(func: (...args: Args) => Return, delay?: number, deps?: unknown[]) => (...args: Args) => void;

export declare const useVisualViewportFrame: () => VisualViewportFrame;
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
interface CameraPromptLabels {
    header?: string;
    photo?: string;
    picture?: string;
    cancel?: string;
}

type CsrRouteContext = Record<string, CsrRouteModuleEntry>;

interface CsrRouteDeclaration {
    args: {
        kind: string;
        name: string;
    }[];
    pageConfig?: PageConfig;
    hasGuard?: boolean;
    hasLoading?: boolean;
    hasNotFound?: boolean;
    hasError?: boolean;
}

type CsrRouteModuleEntry = CsrRouteModuleLoader | {
    loader: CsrRouteModuleLoader;
    isAsyncDefault?: boolean;
    declaration?: CsrRouteDeclaration;
};

type CsrRouteModuleLoader = () => Promise<RouteModuleSource>;

type LazyOption = {
    ssr?: boolean;
    suspense?: boolean;
    loading?: () => ReactNode;
};

interface LazyPreload {
    preload: () => Promise<void>;
}

type LoadedOf<Loaded> = Loaded extends {
    default: infer T;
} ? T : Loaded;

type McpAppOverride = (props: {
    children?: ReactNode;
}) => ReactNode;

interface PageToolOptions {
    name: null | string;
    model: string;
    page: number;
    lastPage: number;
    total: number;
    onSelect: (page: number) => void;
}

type PermissionState = "denied" | "granted" | "prompt" | "prompt-with-rationale";

interface RestoredCall {
    call: "getPhoto" | "pickImage";
    photos: {
        dataUrl: string;
    }[];
}

interface ScreenScopeOptions {
    id: string;
    kind: string;
    label?: string;
    items?: () => ScreenScopeItem[];
}

interface UseCameraOptions {
    promptLabels?: CameraPromptLabels;
    restoreKey?: null | string;
}
```
