# `akanjs/client/native/local-network`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface LocalNetworkApi {
    checkPermission(): Promise<{
        access: PermissionState;
    }>;
    requestPermission(): Promise<{
        access: PermissionState;
    }>;
}

export type PermissionState = "denied" | "granted" | "prompt" | "prompt-with-rationale" | "unknown";

export declare const localNetwork: import("akanjs/client/native.ts").Plugin<LocalNetworkApi, Record<never, never>>;
```
