# `akanjs/common/textParts`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
/** @internal */
export type TextPart = TextPlaceholder | string;

/** @internal */
export interface TextPlaceholder {
    name: string;
    written: string;
    kind?: "count" | "date" | "number" | "plural";
    format?: string;
    forms?: Record<string, TextPart[]>;
}

/** @internal */
export declare const textPartsOf: (raw: string) => TextPart[];
```
