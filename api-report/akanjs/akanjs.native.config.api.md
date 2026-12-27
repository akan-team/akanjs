# `akanjs/native/config`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export declare const API_VERSION = "0.23.0";

/** @internal */
export declare const APP_BACKGROUND: Readonly<Record<AppBackgroundName, AppBackground>>;

/** @internal */
export declare const APP_CSP: Readonly<Record<string, readonly string[]>>;

/** @internal */
export declare const APP_PERMISSIONS: {
    readonly barcode: {
        readonly plugins: readonly [
            "barcode"
        ];
        readonly usage: {
            readonly cameraUsageDescription: "$(PRODUCT_NAME) requires access to the camera to scan codes.";
        };
        readonly web: readonly [
            "camera"
        ];
    };
    readonly bluetooth: {
        readonly plugins: readonly [
            "bluetooth"
        ];
        readonly usage: {
            readonly bluetoothAlwaysUsageDescription: "$(PRODUCT_NAME) requires access to Bluetooth to connect to your devices.";
        };
        readonly web: readonly [
        ];
    };
    readonly camera: {
        readonly plugins: readonly [
            "camera"
        ];
        readonly usage: {
            readonly cameraUsageDescription: "$(PRODUCT_NAME) requires access to the camera to take photos.";
            readonly photoAddUsageDescription: "$(PRODUCT_NAME) requires access to the photo library to take photos.";
            readonly photoUsageDescription: "$(PRODUCT_NAME) requires access to the photo library to take photos.";
        };
        readonly web: readonly [
        ];
    };
    readonly contacts: {
        readonly plugins: readonly [
            "contacts"
        ];
        readonly usage: {
            readonly contactsUsageDescription: "$(PRODUCT_NAME) requires access to the contacts to find people you know.";
        };
        readonly web: readonly [
        ];
    };
    readonly location: {
        readonly plugins: readonly [
            "geolocation"
        ];
        readonly usage: {
            readonly locationAlwaysUsageDescription: "$(PRODUCT_NAME) requires access to the location to get the user's location.";
            readonly locationWhenInUseUsageDescription: "$(PRODUCT_NAME) requires access to the location to get the user's location.";
        };
        readonly web: readonly [
        ];
    };
    readonly microphone: {
        readonly plugins: readonly [
        ];
        readonly usage: {
            readonly microphoneUsageDescription: "$(PRODUCT_NAME) requires access to the microphone for calls and recordings.";
        };
        readonly web: readonly [
            "microphone"
        ];
    };
    readonly nfc: {
        readonly plugins: readonly [
            "nfc"
        ];
        readonly usage: {
            readonly nfcReaderUsageDescription: "$(PRODUCT_NAME) requires access to NFC to read and write tags.";
        };
        readonly web: readonly [
        ];
    };
    readonly push: {
        readonly plugins: readonly [
            "push"
        ];
        readonly usage: {};
        readonly web: readonly [
        ];
    };
    readonly speech: {
        readonly plugins: readonly [
        ];
        readonly usage: {
            readonly microphoneUsageDescription: "$(PRODUCT_NAME) requires access to the microphone to recognize speech.";
            readonly speechRecognitionUsageDescription: "$(PRODUCT_NAME) requires speech recognition to turn speech into text.";
        };
        readonly web: readonly [
            "microphone",
            "speech"
        ];
    };
};

export interface AkanNativeConfig {
    app: {
        id: string;
        name: string;
        fileName?: string;
        version: string;
        build?: number;
        locales?: string[];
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
        values?: Record<string, string>;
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
        targetSdk?: 36 | 37;
        autoplay?: boolean;
        debugAppIdSuffix?: string;
        debugAppNameSuffix?: string;
        googleServices?: string;
    };
    sounds?: string[];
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
            senderPhoto?: boolean;
        };
        ios?: {
            senderPhoto?: boolean;
            pictures?: boolean;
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
        msix?: {
            identity: string;
            publisher: string;
        };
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
        serverOrigins?: string[];
        bin?: string;
        provisioningProfile?: string;
        dmg?: DmgConfig;
    };
    icon?: string | {
        image: string;
        backgroundColor?: string;
    };
    widgets?: WidgetsConfig;
    localNetwork?: LocalNetworkConfig;
    health?: HealthConfig;
    incoming?: IncomingConfig;
    shortcuts?: ShortcutConfig[];
    appGroup?: string;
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

/** @internal */
export interface AppBackground {
    plugins: readonly string[];
    backgroundModes: readonly string[];
    duties: Readonly<Partial<Record<"android" | "ios", string>>>;
}

/** @internal */
export type AppBackgroundName = "audio" | "bluetooth" | "location" | "places" | "recording" | "schedule" | "transfers";

/** @internal */
export interface AppBackgroundSettings {
    plugins: string[];
    backgroundModes: string[];
}

/** @internal */
export interface AppFeatures {
    deepLinkSchemes: boolean;
    desktopServer: boolean;
    updates: boolean;
    widgets: boolean;
    liveActivities: boolean;
    localNetwork: boolean;
    health?: boolean;
    incoming?: boolean;
    documents?: boolean;
    shortcuts?: boolean;
}

/** @internal */
export type AppPermissionName = keyof typeof APP_PERMISSIONS;

/** @internal */
export interface AppPermissionSettings {
    plugins: string[];
    usageDescriptions: Record<string, string>;
    permissions: PermissionsConfig;
    infoPlist: Record<string, NativeValue>;
    entitlements: Record<string, NativeValue>;
    androidManifest: string[];
    warnings: string[];
}

/** @internal */
export declare const BASE_PLUGINS: readonly [
    "app",
    "app-state",
    "browser",
    "opener",
    "auth-session",
    "device",
    "dialog",
    "keyboard",
    "preferences",
    "secure-storage",
    "haptics",
    "splash-screen"
];

/** @internal */
export declare const CARRIED_SERVER = "http://127.0.0.1:$server";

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

/** @internal */
export declare const HEALTH_DUTIES: Record<"android" | "ios", string>;

export interface HealthConfig {
    read?: HealthReadType[];
    write?: HealthWriteType[];
    page: string;
}

export type HealthReadType = "heartRate" | "sleep" | "steps" | HealthWriteType;

export type HealthWriteType = "weight" | "workouts";

export interface IncomingConfig {
    share?: IncomingShareConfig;
    documents?: IncomingDocumentConfig[];
}

export interface IncomingDocumentConfig {
    name: string;
    mime: string;
    extensions?: string[];
    role?: "owner" | "viewer";
    uti?: string;
}

export interface IncomingShareConfig {
    text?: boolean;
    links?: boolean;
    files?: string[];
    maxFiles?: number;
}

export interface LiveActivitiesConfig {
    kinds: string[];
    frequentUpdates?: boolean;
}

export interface LocalNetworkConfig {
    access?: boolean;
    services?: string[];
}

export type LocalText = Record<string, string> | string;

export type NativeValue = NativeValue[] | boolean | number | string | {
    [key: string]: NativeValue;
};

/** @internal */
export interface PermissionContribution {
    permission: AppPermissionName;
    plugins?: string[];
    usageDescriptions?: Record<string, string>;
    infoPlist?: Record<string, NativeValue>;
    entitlements?: Record<string, NativeValue>;
    androidPermissions?: string[];
    androidFeatures?: string[];
}

export type ScopeEntry = Record<string, string>;

export interface ShortcutConfig {
    id: string;
    title: LocalText;
    icon?: {
        image?: string;
        symbol?: string;
    };
    url: string;
    phrases?: Record<string, string[]>;
}

/** @internal */
export declare const WATCHDOG_DEFAULTS: {
    readonly intervalMs: 10000;
    readonly failures: 3;
};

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
    images?: Record<string, string>;
}

/** @internal */
export declare function appBackgroundSettings(names: readonly AppBackgroundName[]): AppBackgroundSettings;

/** @internal */
export declare function appCsp(asked?: CspDirectives, plainOrigins?: readonly string[]): Record<string, string[]>;

/** @internal */
export declare function appPermissionSettings(input: {
    permissions: readonly AppPermissionName[];
    contributions: readonly PermissionContribution[];
    appName: string;
}): AppPermissionSettings;

/** @internal */
export declare function appPlugins(features: AppFeatures, permissionPlugins: readonly string[], listed: readonly string[]): string[];

/** @internal */
export declare function connectUrls(config: CspConfig | undefined): string[];

export declare function defineConfig(config: AkanNativeConfig): AkanNativeConfig;

/** @internal */
export declare function folderFileName(folder: string): string;

/** @internal */
export declare function openSchemes(patterns: readonly string[]): {
    external: string[];
    never: string[];
};

/** @internal */
export declare function serverPolicyOfSetting(raw: {
    restart?: unknown;
    watchdog?: unknown;
}): ServerPolicyResult;

/** @internal */
export declare function usagePlistKeys(descriptions: Record<string, string>): Record<string, string>;
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
type CspConfig = "strict" | CspDirectives | string;

type CspDirectives = Record<string, string | string[]>;

declare const PERMISSION_NAMES: readonly [
    "camera",
    "microphone",
    "location",
    "speech"
];

declare const PLATFORMS: readonly [
    "web",
    "macos",
    "windows",
    "linux",
    "ios",
    "android"
];

type PermissionName = (typeof PERMISSION_NAMES)[number];

type PermissionsConfig = Partial<Record<PermissionName, string | true>>;

type Platform = (typeof PLATFORMS)[number];

interface ServerPolicyResult {
    policy: ServerPolicy;
    problems: string[];
}
```
