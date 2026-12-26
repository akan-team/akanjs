# `akanjs/test/ui`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface Answers {
    [endpoint: string]: unknown;
}

export interface MountOptions {
    answers?: Answers;
    state?: Record<string, unknown>;
    lang?: string;
    path?: string;
}

export declare class Screen {
    private constructor();
    static open(node: ReactNode, options?: MountOptions): Promise<Screen>;
    rerender(node: ReactNode): Promise<void>;
    unmount(): Promise<void>;
    allByRole(role: string, name?: RegExp | string): HTMLElement[];
    byRole(role: string, name?: RegExp | string): HTMLElement;
    byText(text: RegExp | string): HTMLElement;
    press(el: Element): Promise<void>;
    type(el: Element, text: string): Promise<void>;
    key(el: Element, key: string): Promise<void>;
    messages(): string[];
    calls(endpoint: string): unknown[][];
    settle(): Promise<void>;
    waitFor<Value>(read: () => Promise<Value> | Value, timeoutMs?: number): Promise<Exclude<Value, false | null>>;
}

export declare const mount: (node: ReactNode, options?: MountOptions) => Promise<Screen>;
```
