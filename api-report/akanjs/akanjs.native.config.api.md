# `akanjs/native/config`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface AkanNativeConfig {
    app: {
        id: string;
        name: string;
        fileName?: string;
        version: string;
        build?: number;
    };
    web: {
        dir: string;
        build?: string;
        base?: string;
        devEntry?: string;
    };
    plugins?: string[];
    capabilities?: Capability[];
    env?: {
        defaults?: Record<string, string>;
        platforms?: Partial<Record<Platform, Record<string, string>>>;
    };
    shell?: {
        backgroundColor?: string;
        backgroundColorDark?: string;
        devtools?: boolean;
    };
    usageDescriptions?: Record<string, string>;
    privacy?: {
        tracking?: boolean;
        trackingDomains?: string[];
        collectedDataTypes?: Record<string, boolean | string | string[]>[];
        accessedApis?: Record<string, string[]>;
    };
    permissions?: {
        camera?: string | true;
        microphone?: string | true;
        location?: string | true;
        speech?: string | true;
    };
    updates?: {
        url: string;
        publicKey?: string;
        publicKeys?: string[];
        revokedKeys?: string[];
        channel?: string;
        readyTimeout?: number;
        report?: {
            url: string;
        };
        target?: string;
        automatic?: boolean;
        windowsSigners?: string[];
        expiresIn?: number;
    };
    deepLinks?: {
        schemes?: string[];
        domains?: (string | {
            host: string;
            pathPrefixes?: string[];
        })[];
    };
    native?: {
        ios?: {
            infoPlist?: Record<string, NativeValue>;
            entitlements?: Record<string, NativeValue>;
        };
        macos?: {
            entitlements?: Record<string, NativeValue>;
            infoPlist?: Record<string, NativeValue>;
        };
        android?: {
            manifest?: string[];
            application?: string[];
            activity?: string[];
        };
        resources?: {
            from: string;
            to: string;
        }[];
    };
    security?: {
        csp?: "strict" | Record<string, string | string[]> | string;
        shell?: {
            externalSchemes?: string[];
        };
    };
    android?: {
        minWebViewVersion?: number;
        autoplay?: boolean;
        debugAppIdSuffix?: string;
        debugAppNameSuffix?: string;
        googleServices?: string;
    };
    push?: {
        android?: {
            channel?: {
                id: string;
                name: string;
                importance?: "default" | "high" | "low" | "min";
                description?: string;
            };
            smallIcon?: string;
            color?: string;
        };
    };
    keyboard?: {
        resize?: "none" | "resize";
    };
    ios?: {
        hideFormAccessoryBar?: boolean;
        debugAppIdSuffix?: string;
        debugAppNameSuffix?: string;
    };
    desktop?: {
        quitOnLastWindowClosed?: boolean;
        recovery?: "errorPage" | "reload";
        window?: {
            fullscreen?: boolean;
            skipTaskbar?: boolean;
            frameless?: boolean;
        };
        screenCapture?: "auto" | "picker";
        webview2?: "bootstrapper" | "standalone";
        publisher?: string;
        server?: {
            dir: string;
            entry: string;
            env?: Record<string, string>;
            restart?: "forever" | number;
            watchdog?: {
                intervalMs: number;
                failures: number;
            };
        };
        bin?: string;
        dmg?: DmgConfig;
    };
    icon?: string | {
        image: string;
        backgroundColor?: string;
    };
    widgets?: WidgetsConfig;
    splash?: {
        backgroundColor?: string | {
            light: string;
            dark: string;
        };
        image?: string;
        autoHide?: boolean;
        timeout?: number;
    };
}

export interface Capability {
    identifier: string;
    description?: string;
    windows?: ("*" | "main" | number)[];
    platforms?: Platform[];
    permissions: (CapabilityPermission | string)[];
}

export interface CapabilityPermission {
    identifier: string;
    allow?: ScopeEntry[];
    deny?: ScopeEntry[];
}

export interface DmgConfig {
    background?: false | string;
    background2x?: string;
    window?: {
        x?: number;
        y?: number;
        width?: number;
        height?: number;
    };
    iconSize?: number;
    textSize?: number;
    app?: {
        x: number;
        y: number;
    };
    applications?: {
        x: number;
        y: number;
    };
}

export interface LiveActivitiesConfig {
    kinds: string[];
    frequentUpdates?: boolean;
}

export type NativeValue = NativeValue[] | boolean | number | string | {
    [key: string]: NativeValue;
};

export type ScopeEntry = Record<string, string>;

export interface WidgetControlConfig {
    id: string;
    name: string;
    symbol: string;
    toggle?: boolean;
    url?: string;
}

export interface WidgetKindConfig {
    id: string;
    name: string;
    description?: string;
    families?: ("circular" | "inline" | "large" | "medium" | "rectangular" | "small")[];
}

export interface WidgetsConfig {
    kinds?: WidgetKindConfig[];
    liveActivities?: LiveActivitiesConfig;
    controls?: WidgetControlConfig[];
    appGroup?: string;
}

export declare function defineConfig(config: AkanNativeConfig): AkanNativeConfig;
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
declare const PLATFORMS: readonly [
    "web",
    "macos",
    "windows",
    "linux",
    "ios",
    "android"
];

type Platform = (typeof PLATFORMS)[number];
```
