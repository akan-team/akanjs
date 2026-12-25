# `akanjs/common/textParts`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export type TextPart = TextPlaceholder | string;

export interface TextPlaceholder {
    name: string;
    written: string;
    kind?: "count" | "number" | "plural";
    forms?: Record<string, TextPart[]>;
}

export declare const textPartsOf: (raw: string) => TextPart[];
```
