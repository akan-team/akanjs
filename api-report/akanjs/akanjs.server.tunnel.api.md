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
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
interface TunnelReadyFrame {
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
```
