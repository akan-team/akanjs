# `akanjs/server/tunnel`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export declare class TunnelAgent {
    readonly logger: Logger;
    constructor(options: TunnelAgentOptions);
    get ready(): TunnelReadyFrame | null;
    start(): Promise<TunnelReadyFrame>;
    stop(reason?: string): Promise<void>;
}

export interface TunnelAgentIdentity {
    name: string;
    version: string;
    platform: string;
}

export interface TunnelAgentOptions {
    gatewayUrl: string;
    allowInsecureGateway?: boolean;
    token: string;
    hostnames: string[];
    origin: string;
    tcpHost?: string;
    tcpPorts?: readonly number[];
    maxSockets?: number;
    name?: string;
    retryLimit?: number;
    onReady?: (ready: TunnelReadyFrame) => void;
    onLost?: (reason: string) => void;
    onFatal?: (error: Error) => void;
}

export interface TunnelAttachFrame {
    type: "attach";
    version: number;
    sessionId: string;
}

export interface TunnelAttachedFrame {
    type: "attached";
}

export interface TunnelByeFrame {
    type: "bye";
    reason?: string;
}

export type TunnelCloseCode = (typeof tunnelCloseCode)[keyof typeof tunnelCloseCode];

export type TunnelControlFromAgent = TunnelByeFrame | TunnelHelloFrame | TunnelPingFrame | TunnelPongFrame;

export type TunnelControlFromGateway = TunnelByeFrame | TunnelDemandFrame | TunnelPingFrame | TunnelPongFrame | TunnelReadyFrame;

export type TunnelDataFromAgent = TunnelAttachFrame | TunnelEndFrame | TunnelHeadFrame | TunnelResetFrame;

export type TunnelDataFromGateway = TunnelAttachedFrame | TunnelEndFrame | TunnelOpenFrame | TunnelReleaseFrame | TunnelResetFrame;

export interface TunnelDemandFrame {
    type: "demand";
    idle: number;
}

export interface TunnelEndFrame {
    type: "end";
    streamId: string;
}

export declare class TunnelError extends AkanError<TunnelErrorCode> {
}

export type TunnelErrorCode = "invalidGateway" | "neverConnected" | "refused";

export type TunnelFrame = TunnelControlFromAgent | TunnelControlFromGateway | TunnelDataFromAgent | TunnelDataFromGateway;

export interface TunnelHeadFrame {
    type: "head";
    streamId: string;
    status: number;
    statusText?: string;
    headers: TunnelHeaderList;
    body?: boolean;
}

export type TunnelHeaderList = [
    string,
    string
][];

export interface TunnelHelloFrame {
    type: "hello";
    version: number;
    hostnames: string[];
    agent: TunnelAgentIdentity;
}

export interface TunnelOpenFrame {
    type: "open";
    streamId: string;
    kind: TunnelStreamKind;
    hostname: string;
    method?: string;
    path?: string;
    headers?: TunnelHeaderList;
    port?: number;
    body?: boolean;
}

export interface TunnelPingFrame {
    type: "ping";
    at: number;
}

export interface TunnelPongFrame {
    type: "pong";
    at: number;
}

export interface TunnelReadyFrame {
    type: "ready";
    version: number;
    sessionId: string;
    hostnames: string[];
    urls: string[];
    idle: number;
    maxSockets: number;
    heartbeatMs: number;
    expiresAt?: number;
}

export interface TunnelReleaseFrame {
    type: "release";
    streamId: string;
}

export type TunnelResetCode = "canceled" | "internal" | "originRefused" | "originTimeout" | "originUnreachable" | "protocol" | "tooLarge";

export interface TunnelResetFrame {
    type: "reset";
    streamId: string;
    code: TunnelResetCode;
    message?: string;
}

export type TunnelStreamKind = "http" | "tcp" | "websocket";

export type TunnelWsPayloadKind = (typeof tunnelWsPayload)[keyof typeof tunnelWsPayload];

export declare const tunnelCloseCode: {
    readonly unauthorized: 4001;
    readonly unsupportedVersion: 4002;
    readonly hostnameNotGranted: 4003;
    readonly unknownSession: 4004;
    readonly superseded: 4005;
    readonly streamLimit: 4008;
    readonly goingAway: 4009;
};

export declare const tunnelForwardedHeaders: readonly [
    "x-real-ip",
    "x-forwarded-for",
    "x-forwarded-port",
    "x-forwarded-host",
    "x-forwarded-proto",
    "forwarded"
];

export declare const tunnelHopByHopHeaders: readonly [
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "proxy-connection",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade"
];

export declare const tunnelWireContract: {
    readonly version: 1;
    readonly controlPath: "/_tunnel/control";
    readonly dataPath: "/_tunnel/data";
    readonly authScheme: "Bearer";
    readonly defaultIdleSockets: 4;
    readonly defaultMaxSockets: 128;
    readonly defaultHeartbeatMs: 30000;
    readonly chunkBytes: number;
    readonly maxFrameBytes: number;
    readonly stripForwarded: (headers: Headers) => Headers;
    readonly forwardedHeaderNames: readonly [
        "x-real-ip",
        "x-forwarded-for",
        "x-forwarded-port",
        "x-forwarded-host",
        "x-forwarded-proto",
        "forwarded"
    ];
    readonly isHopByHop: (name: string) => boolean;
    readonly headerList: (headers: Headers) => TunnelHeaderList;
    readonly headersOf: (list: TunnelHeaderList) => Headers;
    readonly encodeWsPayload: (kind: TunnelWsPayloadKind, data: Uint8Array) => Uint8Array;
    readonly decodeWsPayload: (frame: Uint8Array) => null | {
        kind: TunnelWsPayloadKind;
        data: Uint8Array;
    };
    readonly parseFrame: (raw: string) => TunnelFrame | null;
};

export declare const tunnelWsPayload: {
    readonly text: 0;
    readonly binary: 1;
    readonly close: 2;
};
```
