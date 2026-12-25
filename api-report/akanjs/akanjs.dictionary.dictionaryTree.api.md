# `akanjs/dictionary/dictionaryTree`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
/** @internal */
export declare class DictionaryTree {
    static texts(models: Record<string, unknown>): TreeText[];
    static isApiText(path: readonly string[]): boolean;
    static write(root: RootDictionary, textsByLocale: Readonly<Record<string, LocaleTexts>>): void;
    static lent(root: RootDictionary, defaultLocale: string): RootDictionary;
    static coverage(root: RootDictionary, locales: readonly string[]): LocaleCoverage[];
}

/** @internal */
export interface LocaleCoverage {
    locale: string;
    texts: TextCount;
    api: TextCount;
}

export type LocaleTexts = Readonly<Record<string, string>>;

/** @internal */
export interface TextCount {
    written: number;
    total: number;
}
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
interface TreeText {
    path: string[];
    key: string;
    text: string;
}
```
