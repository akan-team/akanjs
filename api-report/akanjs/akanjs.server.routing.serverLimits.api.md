# `akanjs/server/routing/serverLimits`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
/** @internal */
export declare class ServerLimits {
    static readonly maxIdleSeconds = 255;
    static readonly defaultIdleSeconds = 120;
    static readonly defaultUploadBodyBytes: number;
    static readonly defaultRequestBodyBytes: number;
    static readonly defaultWsBackpressureBytes: number;
    static readonly loopbackHost = "127.0.0.1";
    readonly idleTimeout: number;
    readonly wsIdleTimeout: number;
    readonly uploadBodyBytes: number;
    readonly requestBodyBytes: null | number;
    readonly wsBackpressureBytes: number;
    constructor(env?: Env);
    get wsSendBuffer(): {
        backpressureLimit: number;
        closeOnBackpressureLimit: boolean;
    };
    static holdOpen<T extends Response | undefined>(server: Pick<Bun.Server<unknown>, "timeout">, req: Request, idleTimeout: number, handle: (body: ArrivingBody | null) => Promise<T> | T): Promise<T>;
    static listenHostname(env?: Env, inContainer?: boolean): string | undefined;
    static serveOwnerOnly<T>(socketPath: string, serve: () => T): T;
    bodyLimitOf(req: Request): null | number;
    refuseDeclared(req: Request): Response | null;
    static limitBody(body: ReadableStream<Uint8Array>, limit: number, onExceeded?: () => void): ReadableStream<Uint8Array>;
    static readText(req: Request, maxBytes: number): Promise<null | string>;
    static payloadTooLarge(): Response;
    static isPayloadTooLarge(error: unknown): boolean;
}
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
declare class ArrivingBody {
    private constructor();
    static of(req: Request, wait?: (waits: boolean) => void): ArrivingBody | null;
    get isSpent(): boolean;
    content(): Promise<ArrayBuffer | ReadableStream<Uint8Array>>;
    request(): Promise<Request>;
}

type Env = Record<string, string | undefined>;
```
