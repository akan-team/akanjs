# `akanjs/common`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
/** @internal */
export declare class AbortSignals {
    static join(signals: (AbortSignal | null | undefined)[]): {
        signal?: AbortSignal;
        dispose: () => void;
    };
    static race<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T>;
    static reasonOf(signal: AbortSignal): unknown;
    static isTimeout(signal: AbortSignal): boolean;
    static isAbort(error: unknown): boolean;
    static isAbortOf(error: unknown, callArgs: unknown[]): boolean;
}

/** @internal */
export interface AkanChangeMap extends AkanGraph {
    since: string;
    summary: {
        [change in AkanGraphChange]: number;
    };
    unmapped: AkanChangedFile[];
}

/** @internal */
export interface AkanChangedFile {
    file: string;
    change: AkanGraphChange;
}

/** @internal */
export interface AkanGraph {
    version: 1;
    nodes: AkanGraphNode[];
    edges: AkanGraphEdge[];
}

/** @internal */
export type AkanGraphChange = "added" | "changed" | "removed";

/** @internal */
export interface AkanGraphEdge {
    from: string;
    to: string;
    kind: AkanGraphEdgeKind;
    label: null | string;
    count: number;
    at: AkanGraphLocation | null;
    change?: Exclude<AkanGraphChange, "changed">;
}

/** @internal */
export type AkanGraphEdgeKind = "binds" | "calls" | "fetches" | "field" | "guard" | "plugs" | "uses" | "wraps";

/** @internal */
export interface AkanGraphField {
    name: string;
    type: null | string;
    array: boolean;
    optional: boolean;
    ref: null | string;
    declaredIn: string;
    at: AkanGraphLocation;
    digest?: string;
    change?: AkanGraphChange;
}

/** @internal */
export interface AkanGraphLocation {
    file: string;
    line: number;
    column: number;
}

/** @internal */
export interface AkanGraphNode {
    id: string;
    kind: AkanGraphNodeKind;
    name: string;
    label: string;
    owner: null | string;
    module: null | string;
    detail: string[];
    at: AkanGraphLocation | null;
    fields?: AkanGraphField[];
    values?: string[];
    doc?: string;
    digest?: string;
    sources?: string[];
    change?: AkanGraphChange;
}

/** @internal */
export type AkanGraphNodeKind = "action" | "adaptor" | "component" | "endpoint" | "enum" | "guard" | "internal" | "layout" | "method" | "model" | "query" | "route" | "scalar" | "slice";

export interface AkanI18nConfig {
    defaultLocale: string;
    locales: string[];
    localePrefix?: AkanLocalePrefix;
    timeZone?: string;
}

/** @internal */
export interface AkanI18nConfigInput {
    defaultLocale?: string;
    locales?: readonly string[];
    localePrefix?: AkanLocalePrefix;
}

export type AkanLocalePrefix = (typeof akanLocalePrefixes)[number];

/** @internal */
export type Align = "center" | "left" | "right";

export interface AppBuild {
    platform: "android" | "ios" | "linux" | "macos" | "windows";
    version: string;
    build: number;
}

export declare class AppHosts {
    static declare(hosts: Iterable<string>): void;
    static reset(): void;
    static allows(host: string, extra?: Iterable<string>): boolean;
    static isRebindSafe(host: string): boolean;
    static nameOf(host: string): null | string;
}

/** @internal */
export declare class Backoff {
    static delay(attempt: number, { min, max, jitter }?: BackoffPolicy): number;
}

export interface BackoffPolicy {
    min?: number;
    max?: number;
    jitter?: number;
}

export type ChangedFields = Readonly<Record<string, unknown>> | readonly string[];

export declare class CommonValueError extends AkanError<CommonValueErrorCode> {
}

export type CommonValueErrorCode = "invalidJwt" | "invalidLocaleConfig" | "invalidVersion" | "roomKeyCycle" | "roomTooLong";

export interface CookieEntry {
    name: string;
    value: string;
}

export declare class CookieJar {
    private constructor();
    static parse(header: null | string | undefined): CookieJar;
    all(name: string): string[];
    read(name: string): CookieRead;
    has(name: string): boolean;
    names(): string[];
    entries(): CookieEntry[];
    readJson(name: string): unknown;
    toMap(): Map<string, CookieEntry>;
    without(drop: (name: string) => boolean): CookieJar;
    toHeader(): string;
}

export interface CookieRead {
    value?: string;
    count: number;
}

export type CrudEndpointArg = {
    type: "body";
    name: string;
    of: "input";
} | {
    type: "param";
    name: string;
    of: "id";
};

export interface CrudEndpointShape {
    key: string;
    verb: CrudVerb;
    type: "mutation" | "query";
    returns: "full" | "light";
    args: readonly CrudEndpointArg[];
}

export type CrudVerb = (typeof crudVerbs)[number];

/** @internal */
export declare const DEFAULT_AKAN_I18N: AkanI18nConfig;

/** @internal */
export type DynamicRecord<Value = unknown> = {
    [key: string]: Value;
};

export declare class Err extends AkanError<string, Record<string, unknown>> {
    static status?: number;
    readonly error: string;
    readonly details?: unknown;
    readonly path?: string;
    readonly timestamp?: string;
    constructor(key: string, data?: Record<string, unknown>, option?: ErrRestoreOption);
    get forwarded(): boolean;
    toString(): string;
    toJSON(): ErrPayload & {
        statusCode: number;
    };
    static fromJSON(this: unknown, payload: ErrPayload): Err;
    static is<Key extends string>(error: unknown, ...keys: Key[]): error is Err & {
        readonly error: Key;
    };
    static is<E extends AkanError>(this: abstract new (...args: never[]) => E, error: unknown, ...codes: E["code"][]): error is E;
    static BadRequest: typeof Err;
    static Unauthorized: typeof Err;
    static Forbidden: typeof Err;
    static NotFound: typeof Err;
    static Conflict: typeof Err;
}

export type ErrConstructor<ErrorKey extends string> = (new (key: ErrorKey, data?: Record<string, unknown>, option?: ErrRestoreOption) => Err) & {
    prototype: Err;
    fromJSON(payload: ErrPayload): Err;
    is<Key extends ErrorKey>(error: unknown, ...keys: Key[]): error is Err & {
        readonly error: Key;
    };
    BadRequest: ErrConstructor<ErrorKey>;
    Unauthorized: ErrConstructor<ErrorKey>;
    Forbidden: ErrConstructor<ErrorKey>;
    NotFound: ErrConstructor<ErrorKey>;
    Conflict: ErrConstructor<ErrorKey>;
};

export interface ErrPayload extends ErrRestoreOption {
    error: string;
    data?: Record<string, unknown>;
}

export interface ErrRestoreOption {
    statusCode?: number;
    code?: string;
    details?: unknown;
    path?: string;
    timestamp?: string;
}

/** @internal */
export declare class EventStream {
    static readonly defaultKeepAliveMs = 15000;
    constructor(onCancel: () => void, { keepAliveMs, keepAliveChunk, maxQueuedBytes, maxDropped, }?: EventStreamOptions);
    get open(): boolean;
    response(headers?: {
        [key: string]: string;
    }): Response;
    write(message: object, id?: number | string): void;
    comment(text: string): void;
    retry(ms: number): void;
    close(): void;
}

export declare class EventStreamError extends AkanError<"readerStalled"> {
}

/** @internal */
export interface EventStreamOptions {
    keepAliveMs?: number;
    keepAliveChunk?: string;
    maxQueuedBytes?: number;
    maxDropped?: number;
}

/** @internal */
export declare class FailureCode {
    static isKey(value: unknown): value is string;
    static isToken(value: unknown): value is string;
    static is(value: unknown): value is string;
}

export interface FetchPolicy<_Returns = unknown> {
    crystalize?: boolean;
    origin?: string;
    token?: string;
    timeout?: false | number;
    signal?: AbortSignal;
    onResync?: () => void;
    onJoined?: () => void;
    onRefused?: (error: unknown) => void;
    retry?: RetryPolicy | false;
    untilAnswered?: boolean;
    changed?: ChangedFields;
    idempotencyKey?: string;
    duringRender?: boolean;
    keepsReads?: boolean;
    keepalive?: boolean;
    forwardVisitor?: boolean;
}

/** @internal */
export interface FileUploadCapability {
    refName: string;
    endpointKey: string;
    prefix?: string;
    sendsEach: boolean;
}

/** @internal */
export interface FrameworkChannel {
    name: string;
    label: string;
    at: AkanGraphLocation;
    messages: FrameworkMessage[];
}

/** @internal */
export interface FrameworkClass {
    name: string;
    members: number;
    at: AkanGraphLocation;
}

/** @internal */
export interface FrameworkFacet {
    id: string;
    name: string;
    packageName: string;
    layer: number;
    files: number;
    classes: FrameworkClass[];
}

/** @internal */
export interface FrameworkImport {
    from: string;
    to: string;
    value: number;
    type: number;
    dynamic: number;
    at: AkanGraphLocation;
}

/** @internal */
export interface FrameworkMap {
    version: 1;
    packages: FrameworkPackage[];
    facets: FrameworkFacet[];
    imports: FrameworkImport[];
    channels: FrameworkChannel[];
    missing: string[];
    cycles: string[][];
}

/** @internal */
export interface FrameworkMessage {
    type: string;
    at: AkanGraphLocation;
    senders: FrameworkSite[];
    handlers: FrameworkSite[];
}

/** @internal */
export interface FrameworkPackage {
    name: string;
    root: string;
}

/** @internal */
export interface FrameworkSite {
    owner: string;
    count: number;
    at: AkanGraphLocation;
}

/** @internal */
export declare const GENERATED_ROOT_LAYOUT_EXPORTS: ReadonlySet<string>;

export declare class IpLiteral {
    static parse(entry: string): null | string;
}

export declare class KeyedQueue {
    get size(): number;
    run<T>(key: string, work: () => Promise<T>): Promise<T>;
}

/** @internal */
export declare const LAYOUT_ROUTE_EXPORTS: ReadonlySet<string>;

export declare class LangChoice {
    static readonly cookie = "akan-lang";
    static readonly storageKey = "akan:lang";
    static readonly maxAgeSeconds: number;
    static known(value: null | string | undefined, locales: readonly string[]): string | undefined;
    static cookieLine(lang: string): string;
}

export declare class LineReturn {
    constructor(run: () => void, { timedAttempts, ...backoff }?: BackoffPolicy & {
        timedAttempts?: number;
    });
    get owed(): boolean;
    owe(): void;
    hold(): void;
    settle(): void;
    static after(ms: null | number, run: (isBack: boolean) => void): () => void;
}

/** @internal */
export declare class LocalePath {
    static omits(locale: string, { defaultLocale, localePrefix }: Omit<LocaleRouting, "locales">): boolean;
    static segmentOf(locale: string, i18n: Omit<LocaleRouting, "locales">): string;
    static split(pathname: string, i18n: LocaleRouting): {
        locale: null | string;
        path: string;
        isPrefixed: boolean;
    };
    static join(locale: string, path: string, i18n: Omit<LocaleRouting, "locales">): string;
}

/** @internal */
export declare class LocaleTag {
    static of(locale: string): string;
    static match(tag: string, locales: readonly string[]): string | undefined;
}

export type LogAttrValue = boolean | null | number | string;

export interface LogAttrs {
    [key: string]: LogAttrValue;
}

/** @internal */
export type LogContextReader = () => LogContextSnapshot | undefined;

/** @internal */
export interface LogContextSnapshot {
    traceId: null | string;
    endpoint: null | string;
    origin: null | string;
    link?: null | string;
    flight?: LogFlightRecorder | null;
    debugSev?: null | number;
}

export interface LogFlightRecorder {
    minSev: number;
    capture(record: LogRecord, written: boolean): void;
}

export type LogFormat = (typeof logFormats)[number];

export type LogLevel = (typeof logLevels)[number];

export interface LogRecord {
    at: number;
    elapsedMs: number;
    level: LogLevel | null;
    sev: number;
    name: string;
    context: string;
    message: string;
    stream: "stderr" | "stdout";
    pid: null | number;
    replicaIdx: null | number;
    role: null | string;
    origin: null | string;
    traceId: null | string;
    endpoint: null | string;
    link?: string;
    attrs?: LogAttrs;
}

export declare class Logger {
    static level: LogLevel;
    static fileLevel: LogLevel;
    static format: LogFormat;
    static role: null | string;
    static consoleOutput: boolean;
    static contextGate: boolean;
    static readonly startAt: number;
    static setLevel(level: LogLevel): void;
    static setFileLevel(level: LogLevel): void;
    static addSink(sink: LoggerSink, { minLevel }?: LoggerSinkOptions): () => void;
    static removeSink(sink: LoggerSink): void;
    static isVerbose(): boolean;
    static get isNdjson(): boolean;
    static shouldLog(logLevel: LogLevel): boolean;
    static levelAtOrAbove(sev: number): LogLevel;
    static render(record: LogRecord): string;
    static formatAttrs(attrs: LogAttrs): string;
    static isPromoted(record: LogRecord): boolean;
    static inlineData(value: unknown, max?: number): string;
    static isSecretKey(name: string): boolean;
    static redactAttrs(attrs: LogAttrs): LogAttrs;
    static emit({ level, name, message, context, attrs }: LoggerEmitInput): void;
    static replay(records: LogRecord[], { evicted }?: {
        evicted?: number;
    }): void;
    name?: string;
    constructor(name?: string);
    trace(msg: string, context?: string, name?: string): void;
    verbose(msg: string, context?: string, name?: string): void;
    debug(msg: string, context?: string, name?: string): void;
    info(msg: string, context?: string, name?: string): void;
    warn(msg: string, context?: string, name?: string): void;
    error(msg: string, context?: string, name?: string): void;
    raw(msg: string, method?: "console" | "process"): void;
    rawLog(msg: string, method?: "console" | "process"): void;
    static trace(msg: string, context?: string, name?: string): void;
    static verbose(msg: string, context?: string, name?: string): void;
    static debug(msg: string, context?: string, name?: string): void;
    static info(msg: string, context?: string, name?: string): void;
    static warn(msg: string, context?: string, name?: string): void;
    static error(msg: string, context?: string, name?: string): void;
    static stripAnsi(msg: string): string;
    static rawLog(msg?: string, method?: "console" | "process", outputStream?: "error" | "log"): void;
    static raw(msg?: string, method?: "console" | "process", outputStream?: "error" | "log"): void;
}

export interface LoggerEmitInput {
    level: LogLevel;
    name: string;
    message: string;
    context?: string;
    attrs?: LogAttrs;
}

export type LoggerSink = (entry: LoggerSinkEntry) => Promise<void> | void;

export interface LoggerSinkEntry {
    stream: "stderr" | "stdout";
    level?: LogLevel;
    message: string;
    plainMessage: string;
    record: LogRecord;
}

export interface LoggerSinkOptions {
    minLevel?: LogLevel;
}

/** @internal */
export declare const MCP_FAILURE_META = "akanjs/failure";

/** @internal */
export declare const MCP_LEGACY_PRIOR_VERSION = "2025-06-18";

/** @internal */
export declare const MCP_LEGACY_VERSION = "2025-11-25";

/** @internal */
export declare const MCP_MODERN_VERSION = "2026-07-28";

/** @internal */
export declare const MCP_SUPPORTED_VERSIONS: readonly [
    "2026-07-28",
    "2025-11-25",
    "2025-06-18"
];

/** @internal */
export type MarkdownBlock = TableBlock | {
    kind: "code";
    lang?: string;
    text: string;
} | {
    kind: "heading";
    level: number;
    text: string;
} | {
    kind: "list";
    items: MarkdownItem[];
} | {
    kind: "para";
    text: string;
} | {
    kind: "quote";
    text: string;
} | {
    kind: "rule";
};

/** @internal */
export declare class MarkdownBlocks {
    static of(source: string): MarkdownBlock[];
    constructor(source: string, before?: MarkdownBlocks);
    get blocks(): MarkdownBlock[];
    grown(source: string): MarkdownBlocks;
}

/** @internal */
export interface MarkdownItem {
    depth: number;
    ordered: boolean;
    num: number;
    text: string;
}

/** @internal */
export type MarkdownSpan = {
    kind: "code";
    text: string;
} | {
    kind: "del";
    text: string;
} | {
    kind: "em";
    text: string;
} | {
    kind: "link";
    text: string;
    href: string;
} | {
    kind: "plain";
    text: string;
} | {
    kind: "strong";
    text: string;
} | {
    kind: "text";
    text: string;
};

/** @internal */
export declare class MarkdownSpans {
    static of(text: string): MarkdownSpan[];
    static isSafeHref(href: string): boolean;
    static plain(text: string): string;
}

/** @internal */
export declare class MarkdownTable {
    static at(lines: string[], at: number): null | {
        block: TableBlock;
        next: number;
    };
}

/** @internal */
export interface McpExposureEndpoint {
    type: string;
    returns: {
        refName: string;
    };
    args: {
        name: string;
        refName: string;
        type: string;
        arrDepth?: number;
        nullable?: boolean;
    }[];
    guards?: string[];
    fileUpload?: "each" | boolean;
    mcp?: McpShelf;
    agents?: boolean;
    destructive?: boolean;
}

/** @internal */
export interface McpExposureOption {
    refName: string;
    key: string;
    readOnly?: boolean;
    view?: boolean;
    agent?: boolean;
}

/** @internal */
export interface McpFailure {
    code: string;
    statusCode?: number;
}

export interface McpOAuthAuthorization {
    clientId: string;
    redirectUri: string;
    state: string;
    challenge: string;
    scope?: string;
}

export declare class McpOAuthClient {
    static readonly resourceWellKnown = "/.well-known/oauth-protected-resource";
    static readonly serverWellKnown = "/.well-known/oauth-authorization-server";
    static readonly openidWellKnown = "/.well-known/openid-configuration";
    static discover(reader: McpOAuthReader, mcpUrl: string, challenge?: null | string): Promise<McpOAuthDiscovery>;
    static resourceUrls(mcpUrl: string, challenge?: null | string): string[];
    static serverUrls(issuer: string): string[];
    static isAnswerOf(server: Pick<McpOAuthMetadata, "issuer" | "sendsIss">, iss: null | string | undefined): boolean;
    static registrationBody(registration: McpOAuthRegistration): Record<string, unknown>;
    static authorizeUrl(server: Pick<McpOAuthMetadata, "authorizationEndpoint" | "resource">, request: McpOAuthAuthorization): string;
    static pkce(): Promise<{
        verifier: string;
        challenge: string;
        state: string;
    }>;
    static challengeOf(verifier: string): Promise<string>;
}

export type McpOAuthDiscovery = {
    ok: false;
    refusal: McpOAuthRefusal;
    issuer?: string;
} | {
    ok: true;
    server: McpOAuthMetadata;
};

export interface McpOAuthMetadata {
    issuer: string;
    authorizationEndpoint: string;
    tokenEndpoint: string;
    registrationEndpoint?: string;
    revocationEndpoint?: string;
    resource: string;
    resourceScopes: string[];
    scopesSupported: string[];
    tokenAuthMethods: string[];
    sendsIss?: boolean;
}

export interface McpOAuthReader {
    read: (url: string) => Promise<unknown>;
    endpoint: (value: string) => string | undefined;
}

export type McpOAuthRefusal = "noMetadata" | "noPkceS256" | "otherResource";

export interface McpOAuthRegistration {
    clientName: string;
    redirectUri: string;
    authMethod: "client_secret_post" | "none";
    applicationType?: "native" | "web";
}

/** @internal */
export type McpProtocolVersion = (typeof MCP_SUPPORTED_VERSIONS)[number];

export type McpShelf = "agent" | boolean;

/** @internal */
export declare class McpWire {
    static readonly protocolVersion = "2025-06-18";
    static request(id: number, method: string, params?: unknown): McpWireRequest;
    static notification(method: string): McpWireRequest;
    static initializeParams(clientName: string, capabilities?: Record<string, unknown>): Record<string, unknown>;
    static headers({ token, sessionId, version, extra }?: McpWireHeaders): Record<string, string>;
    static answerOf(text: string, contentType: null | string, id: number): McpWireAnswer | undefined;
    static coded(carrier: unknown): {
        code?: string;
    };
    static record(value: unknown): Record<string, unknown> | undefined;
}

/** @internal */
export interface McpWireAnswer {
    result?: Record<string, unknown>;
    error?: {
        code?: number;
        message?: string;
        data?: unknown;
    };
}

/** @internal */
export interface McpWireHeaders {
    token?: null | string;
    sessionId?: string;
    version?: string;
    extra?: Record<string, string>;
}

/** @internal */
export interface McpWireRequest {
    jsonrpc: "2.0";
    id?: number;
    method: string;
    params?: unknown;
}

/** @internal */
export type ModuleKind = (typeof moduleKinds)[number];

/** @internal */
export interface ModulePath {
    owner: string;
    kind: ModuleKind;
    name: string;
    folder: string;
    dir: string;
    file: null | string;
}

/** @internal */
export type ModuleRole = (typeof moduleRoles)[number];

/** @internal */
export type ModuleUiRole = (typeof moduleUiRoles)[number];

/** @internal */
export declare const PAGE_ROUTE_EXPORTS: ReadonlySet<string>;

/** @internal */
export interface ParsedRouteModuleKey {
    key: string;
    kind: RouteModuleKind;
    routeSegments: string[];
    moduleSegments: string[];
    sourceRouteSegments: string[];
    ext: string;
    leaf: string;
    pattern: string;
    isInternalRootLayout: boolean;
}

/** @internal */
export declare const RESERVED_ROUTE_CONFIG_EXPORTS: ReadonlySet<string>;

/** @internal */
export declare const ROOT_LAYOUT_ROUTE_EXPORTS: ReadonlySet<string>;

/** @internal */
export declare class RemoteAuthCode {
    static readonly alphabet = "BCDFGHJKLMNPQRSTVWXZ";
    static readonly symbolNum = 8;
    static of(remoteId: string): Promise<string>;
    static loginIdOf(remoteId: string): Promise<string>;
    static normalize(input: string): string;
    static matches(remoteId: string, typed: string): Promise<boolean>;
}

/** @internal */
export declare class RequestLocale {
    static resolve({ localeHeader: rawLocaleHeader, pathHeader, pathname }: RequestLocaleInput, { defaultLocale, locales }: AkanI18nConfig): {
        locale: string;
        path: string;
    };
}

/** @internal */
export interface RequestLocaleInput {
    localeHeader?: null | string;
    pathHeader?: null | string;
    pathname?: string;
}

export declare class RestClient {
    readonly baseUrl: string;
    readonly headers: Headers;
    readonly timeout: number | undefined;
    readonly name: string | undefined;
    constructor(options?: RestClientOptions | string);
    get<Returns>(url: string, options?: RestRequestOptions): Promise<Returns>;
    post<Returns>(url: string, data?: unknown, options?: RestRequestOptions): Promise<Returns>;
    put<Returns>(url: string, data?: unknown, options?: RestRequestOptions): Promise<Returns>;
    delete<Returns>(url: string, options?: RestRequestOptions): Promise<Returns>;
}

export interface RestClientOptions {
    baseUrl?: string;
    headers?: HeadersInit;
    timeout?: number;
    name?: string;
}

export interface RestRefusal {
    method: string;
    host: string;
    status: number;
    body: string;
}

export declare class RestRequestError extends AkanError<"requestFailed", RestRefusal> {
}

export interface RestRequestOptions extends Omit<RequestInit, "body" | "headers" | "method"> {
    headers?: HeadersInit;
    timeout?: number;
}

/** @internal */
export interface RestartPolicy extends BackoffPolicy {
    maxAttempts?: number;
}

/** @internal */
export declare class RestartSchedule {
    constructor({ jitter, ...policy }?: RestartPolicy);
    get attempts(): number;
    get pending(): boolean;
    get exhausted(): boolean;
    next(): number;
    arm(delay: number, run: () => void): void;
    schedule(run: () => void): number;
    cancel(): void;
    reset(): void;
}

export interface RetryPolicy extends BackoffPolicy {
    attempts?: number;
    tryTimeout?: false | number;
}

export declare class RouteConventionError extends AkanError<RouteConventionErrorCode> {
}

export type RouteConventionErrorCode = "implicitLocaleSegment" | "invalidDynamicSegment" | "invalidPageSource" | "invalidRouteKey" | "routeConflict" | "routeOutsideSubRoutes" | "unsupportedCatchAll" | "unsupportedReservedFile";

/** @internal */
export interface RouteLayer<Render> {
    path: string;
    pathSegments: string[];
    isRoot: boolean;
    rootLayouts: Render[];
    renderRootLayouts: Render[];
    renderLayouts: Render[];
    pageRenderRootLayouts: Render[];
    pageRenderLayouts: Render[];
}

/** @internal */
export declare class RouteLayering {
    static of<Render>(route: LayeredRoute<Render>, parent: RouteLayer<Render> | null): RouteLayer<Render>;
}

/** @internal */
export type RouteModuleKind = "layout" | "overrides" | "page";

export interface SessionCookieDuplicate {
    name: string;
    count: number;
}

export declare class SessionCookies {
    static watch(name: (() => string) | string): void;
    static names(): string[];
    static duplicatesIn(jar: CookieJar): SessionCookieDuplicate[];
    static report(duplicates: readonly SessionCookieDuplicate[], host: string): void;
    static sweepOf(duplicates: readonly SessionCookieDuplicate[], host: string, path: string): string[];
}

export interface SessionRead {
    token?: string;
    duplicate?: {
        name: string;
        count: number;
    };
}

/** @internal */
export type SnakeCase<S extends string> = S extends `${infer T}_${infer U}` ? `${Lowercase<T>}_${SnakeCase<U>}` : S;

/** @internal */
export type SnakeCaseObj<T> = {
    [K in keyof T as SnakeCase<K & string>]: T[K] extends object ? SnakeCaseObj<T[K]> : T[K];
};

/** @internal */
export type SnakeMsg<Msg> = SnakeCaseObj<Msg>;

export declare class StoreAccountId {
    static toUuid(accountId: string): string;
    static fromUuid(uuid: string): string;
}

export declare class StoredFileUrl {
    static get prefix(): string;
    static pathOf(url: string): null | string;
}

/** @internal */
export interface TableBlock {
    kind: "table";
    aligns: (Align | null)[];
    head: string[];
    rows: string[][];
}

export type TextData = Record<string, Date | Dayjs | number | string>;

export declare class TrustedProxy {
    static configure(list: null | string | undefined): void;
    static reset(): void;
    static isTrusted(address: null | string | undefined): boolean;
    static isListed(address: null | string | undefined): boolean;
    static clientAddress(headers: Headers, peerAddress: null | string | undefined): null | string;
    static clientAddressBy(proxies: string, headers: Headers, peerAddress: string): null | string;
    static resolve(headers: Headers, peerAddress: null | string | undefined): ResolvedClient;
    static isPrivateAddress(address: string): boolean;
    static isLoopback(address: string): boolean;
}

export declare class TtlLru<V> {
    constructor(maxNum: number);
    get size(): number;
    get(key: string, now?: number): V | undefined;
    set(key: string, value: V, expireAt: number): void;
    forget(key: string): boolean;
    forgetWhere(match: (value: V, key: string) => boolean): void;
    clear(): void;
}

/** @internal */
export interface ValidatePageSourceFileOptions {
    filePath?: string;
}

/** @internal */
export interface ValidateSubRoutePageKeyOptions {
    appName?: string;
    filePath?: string;
}

/** @internal */
export interface WebsocketAuthAckData {
    type: "auth";
    revokedRooms: string[];
    token?: number;
}

/** @internal */
export interface WebsocketAuthRequest {
    key: string;
    data: [
        null | string
    ];
    token?: number;
}

/** @internal */
export interface WebsocketBinaryFrame {
    roomId: string;
    payload: Uint8Array;
}

/** @internal */
export interface WebsocketBinaryMessage {
    key: string;
    data: unknown[];
}

/** @internal */
export interface WebsocketHeartbeatAckData {
    type: "pong";
}

/** @internal */
export interface WebsocketHeartbeatRequest {
    key: string;
    data: [
    ];
}

export declare const addressBlockOf: (address: string) => string;

export declare const akanLocalePrefixes: readonly [
    "always",
    "as-needed"
];

/** @internal */
export declare const applyMixins: (derivedCtor: Cls, constructors: (Cls | undefined)[], avoidKeys?: Set<string>) => Cls<unknown>;

/** @internal */
export declare function assertUniqueRoutePatterns(entries: {
    key: string;
    pattern: string;
}[]): void;

export declare const authTokenKey: () => string;

/** @internal */
export declare const barrelFacetDirs: readonly [
    "ui",
    "webkit",
    "srvkit",
    "common",
    "plugin"
];

/** @internal */
export declare const baseFieldNames: readonly string[];

export declare const bearerTokenOf: (authorization: null | string | undefined) => null | string;

export declare const capitalize: (str: string) => string;

export declare const clamp: (value: number, min: number, max: number) => number;

/** @internal */
export declare const clientAddressFromHeaders: (headers: Headers, isTrusted?: (address: string) => boolean) => null | string;

/** @internal */
export declare const clientPortFromHeaders: (headers: Headers) => null | number;

/** @internal */
export declare const compareExportNames: (a: string, b: string) => number;

/** @internal */
export declare function compareRouteSpecificity(a: string, b: string): number;

export declare const crudEndpointsOf: (refName: string) => CrudEndpointShape[];

export declare const crudVerbs: readonly [
    "get",
    "create",
    "update",
    "remove"
];

/** @internal */
export declare const databaseStateNames: (refName: string) => {
    model: string;
    modelLoading: string;
    modelForm: string;
    modelFormLoading: string;
    modelFormUploading: string;
    modelSubmit: string;
    modelViewAt: string;
    modelModal: string;
    modelDraft: string;
    modelOperation: string;
    defaultModel: string;
};

export declare const decodeJwtPayload: <T = unknown>(jwt: string) => T;

export declare const deepObjectify: <T = unknown>(obj: T | null | undefined, option?: DeepObjectifyOption) => T;

/** @internal */
export declare const documentMethodNames: readonly string[];

/** @internal */
export declare const encodeRoutePath: (path: string) => string;

/** @internal */
export declare const endpointNames: (key: string) => {
    subscribe: string;
    listen: string;
};

/** @internal */
export declare const facetBarrelNamesOf: (facet: string, files: string[], dirs: string[]) => string[];

/** @internal */
export declare const facetBarrelOf: (facet: string, files: string[], dirs: string[]) => string;

/** @internal */
export declare const fileUploadContract: {
    readonly handlerKey: "akan:uploadFiles";
    readonly fields: {
        readonly files: "files";
        readonly metas: "metas";
        readonly type: "type";
        readonly parentId: "parentId";
    };
    readonly buildMetas: (fileList: FileList | File[]) => {
        lastModifiedAt: string;
        size: number;
    }[];
};

/** @internal */
export declare const formSetterNames: (className: string, key: string) => {
    field: string;
    Field: string;
    setFieldOnModel: string;
    addFieldOnModel: string;
    subFieldOnModel: string;
    addOrSubFieldOnModel: string;
    moveFieldOnModel: string;
    uploadFieldOnModel: string;
    postSetField: string;
};

export declare const formatNumber: (numString: string) => string;

export declare const formatPhone: (value: string) => string;

/** @internal */
export declare const forwardedHeaders: readonly [
    "x-real-ip",
    "x-forwarded-for",
    "x-forwarded-port",
    "x-forwarded-host",
    "x-forwarded-proto"
];

/** @internal */
export declare const generatedFileGlobs: string[];

/** @internal */
export declare const generatedLibFacetFiles: readonly [
    "cnst.ts",
    "db.ts",
    "dict.ts",
    "sig.ts",
    "srv.ts",
    "st.ts",
    "usePage.ts",
    "useClient.ts",
    "useServer.ts"
];

/** @internal */
export declare const generatedModuleUiIndexPattern: RegExp;

/** @internal */
export declare const getAllPropertyDescriptors: (objRef: Cls) => {
    [key: string]: PropertyDescriptor;
};

/** @internal */
export declare const getBasePathFromPathname: (pathname: string, { basePaths, i18n, headerBasePath, }: {
    basePaths: Iterable<string>;
    i18n?: Pick<AkanI18nConfig, "defaultLocale" | "locales">;
    headerBasePath?: null | string;
}) => null | string;

/** @internal */
export declare function getPageSourceFileViolation(filePath: string): null | string;

/** @internal */
export declare function getRouteExports(kind: "layout" | "page", { rootLayout }?: {
    rootLayout?: boolean | undefined;
}): ReadonlySet<string>;

export declare const hasErrKey: <Key extends string>(error: unknown, keys: readonly Key[]) => error is {
    readonly error: Key;
};

/** @internal */
export declare const hostFromRequest: (headers: Headers, url: URL) => string;

/** @internal */
export declare const internalLibDirs: readonly [
    "__lib",
    "__scalar",
    "__client",
    "__locale"
];

export declare const interpolateTranslation: (message: string, data: Record<string, unknown> | undefined, lang?: string) => string;

export declare const isAuthTokenKey: (key: string) => boolean;

export declare const isDayjs: typeof dayjs.isDayjs;

export declare const isEmail: (email?: null | string) => boolean;

/** @internal */
export declare const isGeneratedFile: (relativePath: string) => boolean;

/** @internal */
export declare const isGuardRefusal: (error: unknown) => error is {
    statusCode: 401 | 403;
};

/** @internal */
export declare const isInternalLibDir: (dirname: string) => boolean;

/** @internal */
export declare const isJsonContentType: (contentType: null | string) => boolean;

/** @internal */
export declare const isMcpDescribableArg: (arg: {
    refName: string;
}) => boolean;

export declare const isOwnAuthToken: (jwt: string) => boolean;

export declare const isPhoneNumber: (phone?: null | string) => boolean;

/** @internal */
export declare const isQueryEqual: (value1: unknown, value2: unknown) => boolean;

/** @internal */
export declare const isRecord: (value: unknown) => value is Record<string, unknown>;

/** @internal */
export declare function isRouteSourceFile(filePath: string): boolean;

/** @internal */
export declare const isSameRouteSegment: (segment: string, requested: string) => boolean;

export declare const isThenable: (value: unknown) => value is PromiseLike<unknown>;

export declare const isUnreachable: (error: unknown) => boolean;

export declare const isValidDate: (d: Date | Dayjs | string) => boolean;

/** @internal */
export declare const legacyAuthTokenKey = "jwt";

/** @internal */
export declare const localeLibDir = "__locale";

/** @internal */
export declare const localeOfFile: (file: string) => null | string;

export declare const logFormats: readonly [
    "text",
    "ndjson",
    "ndjson-only"
];

export declare const logLevels: readonly [
    "trace",
    "verbose",
    "debug",
    "info",
    "warn",
    "error"
];

/** @internal */
export declare const logSeverity: {
    readonly trace: 1;
    readonly verbose: 3;
    readonly debug: 5;
    readonly info: 9;
    readonly warn: 13;
    readonly error: 17;
};

export declare const lowerlize: (str: string) => string;

/** @internal */
export declare function matchRoutePattern(pattern: string, pathname: string): Record<string, string> | null;

/** @internal */
export declare const mcpBaseVerbOf: (refName: string, key: string) => CrudVerb | null;

/** @internal */
export declare const mcpHintsOf: (key: string, endpoint: {
    type: string;
    destructive?: boolean;
}) => {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
};

/** @internal */
export declare const mcpRefusalOf: (endpoint: McpExposureEndpoint, { refName, key, readOnly, view, agent }: McpExposureOption) => null | string;

export declare const mergeVersion: (major: number, minor: number, patch: number) => string;

export declare const modelNames: (refName: string) => {
    getModel: string;
    loadModel: string;
    loadModelMany: string;
    createModel: string;
    createModelMany: string;
    updateModel: string;
    changeModel: string;
    removeModel: string;
    removeModelMany: string;
    modelModel: string;
    modelLoader: string;
    modelCache: string;
    modelId: string;
    lightModel: string;
    viewModel: string;
    getModelView: string;
    modelView: string;
    editModel: string;
    getModelEdit: string;
    modelEdit: string;
    modelObj: string;
    modelObjList: string;
    modelObjInsight: string;
    mergeModel: string;
    createModelInForm: string;
    updateModelInForm: string;
    checkModelSubmitable: string;
    submitModel: string;
    newModel: string;
    setModel: string;
    resetModel: string;
    invalidateModel: string;
    loadModelFormDraft: string;
    restoreModelFormDraft: string;
    discardModelFormDraft: string;
    writeOnModel: string;
    setViewOfModel: string;
    exportCsvOfModel: string;
    exportJsonOfModel: string;
    model: string;
    modelLoading: string;
    modelForm: string;
    modelFormLoading: string;
    modelFormUploading: string;
    modelSubmit: string;
    modelViewAt: string;
    modelModal: string;
    modelDraft: string;
    modelOperation: string;
    defaultModel: string;
};

/** @internal */
export declare const moduleAbstractFileOf: (name: string) => string;

/** @internal */
export declare const moduleFolderOf: (kind: ModuleKind, name: string) => string;

/** @internal */
export declare const moduleKindOfLibDir: (dirname: string) => Exclude<ModuleKind, "scalar"> | null;

export declare const moduleKinds: readonly [
    "database",
    "service",
    "scalar"
];

/** @internal */
export declare const moduleNames: (refName: string) => {
    service: string;
    ServiceClass: string;
    SliceClass: string;
    ModelClass: string;
    FilterClass: string;
    SignalClass: string;
    InternalClass: string;
    EndpointClass: string;
};

/** @internal */
export declare const modulePathOf: (relativePath: string) => ModulePath | null;

/** @internal */
export declare const moduleRequiredRoleOf: {
    readonly database: "constant";
    readonly service: "service";
    readonly scalar: "constant";
};

/** @internal */
export declare const moduleRoleFileOf: (name: string, role: ModuleRole) => string;

/** @internal */
export declare const moduleRoleOf: (fileName: string) => ModuleRole | null;

/** @internal */
export declare const moduleRoles: readonly [
    "constant",
    "dictionary",
    "document",
    "service",
    "signal",
    "store"
];

/** @internal */
export declare const moduleRolesOf: {
    readonly database: readonly [
        "constant",
        "dictionary",
        "document",
        "service",
        "signal",
        "store"
    ];
    readonly service: readonly [
        "dictionary",
        "service",
        "signal",
        "store"
    ];
    readonly scalar: readonly [
        "constant",
        "dictionary",
        "document"
    ];
};

/** @internal */
export declare const moduleUiFileOf: (name: string, role: ModuleUiRole) => string;

/** @internal */
export declare const moduleUiIndexOf: (kind: ModuleKind, name: string, fileNames: readonly string[]) => null | string;

/** @internal */
export declare const moduleUiRoleOf: (fileName: string) => ModuleUiRole | null;

/** @internal */
export declare const moduleUiRoles: readonly [
    "Template",
    "Unit",
    "Util",
    "View",
    "Zone"
];

/** @internal */
export declare const moduleUiRolesOf: {
    readonly database: readonly [
        "Template",
        "Unit",
        "Util",
        "View",
        "Zone"
    ];
    readonly service: readonly [
        "Util",
        "Zone"
    ];
    readonly scalar: readonly [
        "Template",
        "Unit"
    ];
};

/** @internal */
export declare const narrowestMcpShelf: (shelves: readonly McpShelf[]) => McpShelf;

/** @internal */
export declare const normalizeIpAddress: (address: string) => string;

/** @internal */
export declare function normalizeRoutePattern(segments: string[]): string;

export declare const objectify: <T extends object>(obj: T, keys?: (keyof T)[]) => Partial<T>;

/** @internal */
export declare const originFromRequest: (headers: Headers, url: URL) => string;

/** @internal */
export declare const ownerOf: (relativePath: string) => null | string;

export declare function parseAkanI18nEnv(env?: Record<string, string | undefined>): AkanI18nConfig;

export declare const parseBasePaths: (value: Set<string> | null | string | string[] | undefined) => string[];

/** @internal */
export declare function parseRouteModuleKey(key: string): ParsedRouteModuleKey;

export declare const parseSearchParams: (search: string) => {
    [key: string]: string | string[];
};

/** @internal */
export declare const parseSubRouteHosts: (value: null | string | undefined) => Record<string, string[]>;

export declare const pathGet: (path: (number | string)[] | string, obj: unknown, separator?: string, fallback?: unknown) => unknown;

/** @internal */
export declare const pathGetLoose: (path: readonly string[] | string, obj: unknown, separator?: string, fallback?: unknown) => unknown;

export declare const pathSet: <T>(obj: T, path: readonly PathSegment[] | string, value: unknown) => T;

export declare const plainFieldsOf: (source: object) => Record<string, unknown>;

/** @internal */
export declare const queryNames: (queryKey: string) => {
    list: string;
    listIds: string;
    find: string;
    findId: string;
    pick: string;
    pickId: string;
    exists: string;
    count: string;
    insight: string;
    query: string;
    remove: string;
    removeOne: string;
    purge: string;
    update: string;
    updateOne: string;
};

export declare const randomPick: <T = unknown>(arr: T[] | readonly T[]) => T;

export declare const randomPicks: <T>(arr: T[] | readonly T[], count?: number, allowDuplicate?: boolean) => T[];

/** @internal */
export declare const readLogContext: () => LogContextSnapshot | undefined;

export declare const readSessionToken: (jar: CookieJar) => SessionRead;

/** @internal */
export declare const registerLogContextReader: (reader: LogContextReader | null) => void;

/** @internal */
export declare const replicaIdxOf: (value: string | undefined) => null | number;

/** @internal */
export declare function resolveAkanI18nConfig(input?: AkanI18nConfigInput): AkanI18nConfig;

/** @internal */
export declare const resolveFileUploadCapability: (serializedSignal: Record<string, {
    prefix?: string;
    endpoint: Record<string, {
        fileUpload?: "each" | boolean;
    }>;
}>) => FileUploadCapability | null;

/** @internal */
export declare const resolveSubRouteHosts: ({ subRoutes, basePaths, env, }: {
    subRoutes: Record<string, string[]>;
    basePaths: Iterable<string>;
    env?: null | string;
}) => {
    subRoutes: Record<string, string[]>;
    ignoredBasePaths: string[];
};

export declare const retiredAuthTokenKeys: () => string[];

export declare const round: (value: number, digits?: number) => number;

/** @internal */
export declare function routeSegmentToPatternPart(segment: string): string;

/** @internal */
export declare function routeSegmentToTreePath(segment: string): string;

/** @internal */
export declare const scalarLibDir = "__scalar";

export declare const sessionTokenContract: {
    readonly header: "x-akan-session-tokens";
    readonly body: "body";
    readonly makeHeaders: () => Record<string, string>;
    readonly asksForBody: (headers: Headers) => boolean;
};

export declare const sleep: (ms: number) => Promise<unknown>;

export declare const sliceNames: (refName: string, suffix?: string) => {
    slice: string;
    state: {
        defaultModel: string;
        modelInitList: string;
        modelInsight: string;
        modelList: string;
        modelListLoading: string;
        modelInitAt: string;
        modelStaleAt: string;
        lastPageOfModel: string;
        pageOfModel: string;
        limitOfModel: string;
        hasMoreOfModel: string;
        isCumulativeOfModel: string;
        isRefreshingOfModel: string;
        hasInsightOfModel: string;
        queryArgsOfModel: string;
        sortOfModel: string;
        modelSelection: string;
    };
    action: {
        initModel: string;
        refreshModel: string;
        selectModel: string;
        setPageOfModel: string;
        loadMoreOfModel: string;
        setLimitOfModel: string;
        setQueryArgsOfModel: string;
        setSortOfModel: string;
        applyLiveModel: string;
        watchLiveModel: string;
    };
    endpoint: {
        list: string;
        insight: string;
        live: string;
        subscribeLive: string;
        init: string;
        getInit: string;
        initResult: string;
    };
};

/** @internal */
export declare const slicePageArgs: readonly [
    {
        readonly name: "skip";
        readonly refName: "Int";
    },
    {
        readonly name: "limit";
        readonly refName: "Int";
    },
    {
        readonly name: "sort";
        readonly refName: "String";
    }
];

export declare const splitVersion: (version: string) => {
    major: string;
    minor: string;
    patch: string;
};

/** @internal */
export declare const stateSetterName: (key: string) => string;

/** @internal */
export declare const toError: (reason: unknown) => Error;

/** @internal */
export declare const toPathSegments: (path: readonly PathSegment[] | string) => any[];

/** @internal */
export declare const trimSlashes: (value: string) => string;

/** @internal */
export declare const trimTrailingSlashes: (value: string) => string;

/** @internal */
export declare function tryParseRouteModuleKey(key: string): ParsedRouteModuleKey | null;

/** @internal */
export declare function validatePageSourceFile(filePath: string, options?: ValidatePageSourceFileOptions): boolean;

/** @internal */
export declare function validateSubRoutePageKey(key: string, basePaths: Iterable<string>, options?: ValidateSubRoutePageKeyOptions): void;

/** @internal */
export declare const websocketAuthContract: {
    readonly key: "__auth";
    readonly makeRequest: (jwt: null | string, token?: number) => WebsocketAuthRequest;
    readonly makeAck: (revokedRooms: string[], token?: number) => WebsocketAuthAckData;
    readonly readJwt: (data: unknown) => null | string;
};

/** @internal */
export declare const websocketBinaryFrameContract: {
    readonly encode: ({ roomId, payload }: WebsocketBinaryFrame) => Uint8Array;
    readonly decode: (data: ArrayBuffer | Uint8Array) => WebsocketBinaryFrame | null;
};

/** @internal */
export declare const websocketBinaryMessageContract: {
    readonly encode: ({ key, data }: WebsocketBinaryMessage) => Uint8Array<ArrayBuffer> | null;
    readonly decode: (data: ArrayBuffer | Uint8Array) => WebsocketBinaryMessage | null;
};

/** @internal */
export declare const websocketCredentialContract: {
    readonly expiredCode: 4401;
    readonly expiredReason: "credential expired";
    readonly revokedReason: "credential revoked";
    readonly expiresAtOf: (jwt: string) => null | number;
};

/** @internal */
export declare const websocketHeartbeatContract: {
    readonly key: "__ping";
    readonly intervalMs: 45000;
    readonly silenceMs: number;
    readonly makeRequest: () => WebsocketHeartbeatRequest;
    readonly makeAck: () => WebsocketHeartbeatAckData;
};
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
type Cls<T = unknown> = new (...args: never[]) => T;

interface DeepObjectifyOption {
    serializable?: boolean;
    convertDate?: "number" | "string";
}

interface LayeredRoute<Render> {
    path: string;
    renderLayout?: Render;
    isRootLayout?: boolean;
    renderOverrides?: Render;
    pageIncludesOwnLayout?: boolean;
}

type LocaleRouting = Pick<AkanI18nConfig, "defaultLocale" | "localePrefix" | "locales">;

type PathSegment = number | string;

interface ResolvedClient {
    address: null | string;
    forwarded: boolean;
}
```
