# `akanjs/client/native/store-review`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface StoreReviewApi {
    request(): Promise<StoreReviewResult>;
}

export interface StoreReviewResult {
    asked: boolean;
}

export declare const storeReview: import("akanjs/client/native.ts").Plugin<StoreReviewApi, Record<never, never>>;
```
