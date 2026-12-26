# `akanjs/server/buildContract`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface AkanImageConfig {
    deviceSizes: number[];
    imageSizes: number[];
    formats: AkanImageFormat[];
    qualities: number[];
    minimumCacheTTL: number;
    remotePatterns: AkanImagePattern[];
    localPatterns: Pick<AkanImagePattern, "pathname" | "search">[];
    dangerouslyAllowSVG: boolean;
    maximumRedirects: number;
    fetchTimeoutMs: number;
    maxRemoteBytes: number;
    maxConcurrency: number;
    maxCacheBytes?: number;
    maxQueue?: number;
    maxInputPixels?: number;
    dangerouslyAllowLocalIP?: boolean;
}

/** @internal */
export type BaseBuildArtifact = {
    rscClientUrl: string;
    rscRuntimeClientManifest?: ClientManifest;
    rscRuntimeSsrManifest?: SsrManifest;
    vendorMap: Record<string, string>;
    pagesBundlePath: string;
    pagesBundleBuildId: number;
    cssAssets: Record<string, CssAsset>;
    dictAssets?: Record<string, DictAsset>;
    dictRoutes?: Record<string, number[]>;
    dictGroups?: Record<string, number>;
    domains: string[];
    subRoutes: {
        [key: string]: string[];
    };
    basePaths: string[];
    branches: string[];
    i18n: AkanI18nConfig;
    imageConfig: AkanImageConfig;
    deepLinkAssociations?: MobileDeepLinkAssociation[];
    web?: AkanWebConfig;
};

/** @internal */
export interface BuildChangesPayload {
    workspaceRoot: string;
    changes: AkanChangeMap | {
        error: string;
    };
}

/** @internal */
export interface BuildFrameworkPayload {
    workspaceRoot: string;
    framework: FrameworkMap | null;
}

/** @internal */
export interface BuildGraphPayload {
    workspaceRoot: string;
    graph: AkanGraph;
}

/** @internal */
export type BuildPhase = "backend" | "barrel" | "csr" | "css" | "pages" | "route" | "scan" | "ssr";

/** @internal */
export interface BuildRouteClientResult {
    manifestDelta: ClientManifest;
    ssrManifestDelta: SsrManifest;
    newEntries: string[];
    discoveredEntries?: string[];
    clientDeps: string[];
    clientDepsByEntry?: Record<string, string[]>;
    seenGeneration?: number;
    dictionaryGroups?: null | string[];
}

/** @internal */
export type BuildRouteResultPayload = Omit<BuildRouteClientResult, "ssrManifestDelta"> & {
    ssrManifestDelta: SsrManifest["moduleMap"];
    routeId?: string;
    generation?: number;
};

/** @internal */
export type BuilderControl = {
    type: "builder-shutdown";
    reason: string;
};

/** @internal */
export type BuilderCsrReq = {
    type: "build-csr";
    id: number;
    reason: string;
    shell?: boolean;
};

/** @internal */
export type BuilderCsrRes = {
    type: "build-csr-res";
    id: number;
    ok: false;
    error: string;
    kind?: BuilderFailureKind;
} | {
    type: "build-csr-res";
    id: number;
    ok: true;
};

/** @internal */
export type BuilderEvent = {
    type: "backend-ready";
    pid: number;
} | {
    type: "boot-armed";
} | {
    type: "build-status";
    data: DevBuildStatus;
} | {
    type: "builder-metrics";
    data: BuilderMetrics;
} | {
    type: "builder-ready";
    buildId?: string;
} | {
    type: "csr-updated";
    data: CsrUpdatedPayload;
} | {
    type: "css-updated";
    data: CssPayload;
} | {
    type: "invalidate";
    kinds: ("code" | "config" | "css")[];
    files: string[];
    generation?: number;
    devPlan: DevChangePlan;
} | {
    type: "pages-updated";
    data: PagesBundlePayload;
} | {
    type: "ssr-updated";
    data: SsrUpdatedPayload;
};

/** @internal */
export type BuilderFailureKind = "unavailable";

/** @internal */
export type BuilderGraphReq = {
    type: "build-graph";
    id: number;
    changes?: {
        since: null | string;
    };
    framework?: boolean;
};

/** @internal */
export type BuilderGraphRes = {
    type: "build-graph-res";
    id: number;
    ok: false;
    error: string;
    kind?: BuilderFailureKind;
} | {
    type: "build-graph-res";
    id: number;
    ok: true;
    data: BuildChangesPayload | BuildFrameworkPayload | BuildGraphPayload;
};

/** @internal */
export type BuilderMessage = BuilderControl | BuilderEvent | BuilderRequest | BuilderResponse;

/** @internal */
export interface BuilderMetrics {
    rssBytes: number;
    generation: number;
    workCount: number;
}

/** @internal */
export type BuilderReq = {
    type: "build-route";
    id: number;
    routeId: string;
    seeds: string[];
    graphSeeds?: string[];
    knownEntries: string[];
    generation?: number;
};

/** @internal */
export type BuilderRequest = BuilderCsrReq | BuilderGraphReq | BuilderReq;

/** @internal */
export type BuilderRes = {
    type: "build-route-res";
    id: number;
    ok: false;
    error: string;
    kind?: BuilderFailureKind;
} | {
    type: "build-route-res";
    id: number;
    ok: true;
    data: BuildRouteResultPayload;
};

/** @internal */
export type BuilderResponse = BuilderCsrRes | BuilderGraphRes | BuilderRes;

/** @internal */
export type BuilderStateReason = "builder-recycle";

/** @internal */
export interface ChangeBatch {
    files: string[];
    kinds: Set<Exclude<ChangeKind, "ignore">>;
    trace?: HmrTrace;
}

/** @internal */
export type ChangeKind = "code" | "config" | "css" | "ignore";

/** @internal */
export type ClientManifest = Record<string, ClientManifestEntry>;

/** @internal */
export interface ClientManifestEntry {
    id: string;
    chunks: string[];
    name: string;
    async?: boolean;
}

/** @internal */
export interface CsrUpdatedPayload {
    generation: number;
    mode: "registry";
    reload: boolean;
    reason?: string;
    patchUrl?: string;
    changedIds?: string[];
    trace?: HmrTrace;
}

/** @internal */
export interface CssAsset {
    cssUrl: string;
    cssRelPath: string;
    splitFontSrcs?: Record<string, string>;
}

/** @internal */
export interface CssPayload {
    cssAssets: Record<string, {
        cssUrl: string;
        cssRelPath: string;
    }>;
    cssBase64ByUrl: Record<string, string>;
    generation?: number;
    changedFiles?: string[];
    reason?: BuilderStateReason;
}

/** @internal */
export interface DevBuildStatus {
    generation: number;
    phase: BuildPhase;
    ok: boolean;
    files: string[];
    message?: string;
    scope?: string;
}

/** @internal */
export type DevChangeAction = "rebuild-client" | "rebuild-css" | "report-error" | "restart-backend" | "restart-dev-host";

/** @internal */
export interface DevChangePlan {
    generation: number;
    files: string[];
    generatedFiles: string[];
    roles: DevChangeRole[];
    actions: DevChangeAction[];
    reasonByFile: Record<string, string[]>;
    metadataFiles: string[];
    restartsBackend: boolean;
}

/** @internal */
export type DevChangeRole = "barrel" | "client" | "config" | "css" | "server" | "shared";

/** @internal */
export interface DictAsset {
    url: string;
    relPath: string;
    bytes?: number;
    parts?: Record<string, {
        url: string;
        relPath: string;
    }>;
    routeParts?: {
        table: {
            url: string;
            relPath: string;
        };
        files: {
            url: string;
            relPath: string;
            bytes?: number;
        }[];
    };
}

/** @internal */
export interface HmrTrace {
    eventAt?: number;
    flushAt?: number;
    batchAt?: number;
    spawnAt?: number;
    workerStartAt?: number;
    workerAt?: number;
    patchAt?: number;
    sentAt?: number;
    broadcastAt?: number;
}

/** @internal */
export interface PagesBundlePayload {
    bundlePath: string;
    buildId: number;
    generation?: number;
    changedFiles?: string[];
    reason?: BuilderStateReason;
    trace?: HmrTrace;
    serverTouched?: boolean;
}

/** @internal */
export interface RoutesManifest {
    routeIds: string[];
    clientManifest: ClientManifest;
    ssrManifest: SsrManifest;
    knownEntries: string[];
    modulePreloads?: ModulePreloadTable;
}

/** @internal */
export interface SsrManifest {
    moduleLoading: null | {
        prefix: string;
        crossOrigin?: string;
    };
    moduleMap: Record<string, Record<string, SsrManifestEntry>>;
}

/** @internal */
export interface SsrManifestEntry {
    id: string;
    chunks: string[];
    name: string;
    async?: boolean;
}

/** @internal */
export interface SsrUpdatedPayload {
    generation: number;
    reload: boolean;
    reason?: string;
    patchUrl?: string;
    changedIds?: string[];
    trace?: HmrTrace;
    hold?: boolean;
    batchGeneration?: number;
    epoch?: number;
    first?: boolean;
}
```
