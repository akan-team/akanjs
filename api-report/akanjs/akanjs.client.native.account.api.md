# `akanjs/client/native/account`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface AccountApi {
    set(args: AccountMark): Promise<void>;
    left(): Promise<{
        left: Record<string, number>;
    }>;
}

export interface AccountMark {
    account: null | string;
    signedOut?: boolean;
}

export declare const account: import("akanjs/client/native.ts").Plugin<AccountApi, Record<never, never>>;
```
