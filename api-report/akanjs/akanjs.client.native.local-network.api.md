# `akanjs/client/native/local-network`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface DiscoverOptions {
    onError?: (error: AkanNativeError) => void;
}

export interface LocalNetworkApi {
    checkPermission(): Promise<{
        access: PermissionState;
    }>;
    requestPermission(): Promise<{
        access: PermissionState;
    }>;
    pickService(options: {
        type: string;
    }): Promise<LocalService | null>;
    startDiscovery(options: {
        id: string;
        type: string;
    }): Promise<void>;
    stopDiscovery(options: {
        id: string;
    }): Promise<void>;
}

export interface LocalNetworkEvents {
    services: {
        id: string;
        services: LocalService[];
    };
    discoveryError: {
        id: string;
        code: ErrorCode;
        message: string;
    };
}

export interface LocalService {
    name: string;
    type: string;
    host: string;
    port: number;
    addresses: string[];
    txt: Record<string, string>;
}

export type PermissionState = "denied" | "granted" | "prompt" | "prompt-with-rationale" | "unknown";

export declare function discoverServices(type: string, onServices: (services: LocalService[]) => void, { onError }?: DiscoverOptions): () => void;

export declare const localNetwork: import("akanjs/client/native.ts").Plugin<LocalNetworkApi, LocalNetworkEvents>;
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
declare const ERROR_CODES: readonly [
    "UNSUPPORTED",
    "PERMISSION_DENIED",
    "CANCELLED",
    "TIMEOUT",
    "INVALID_ARGS",
    "NOT_FOUND",
    "NOT_ALLOWED",
    "INTERNAL"
];

type ErrorCode = (typeof CONTRACT_ERROR_CODES)[number];
```
