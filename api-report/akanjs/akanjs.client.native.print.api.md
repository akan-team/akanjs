# `akanjs/client/native/print`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface PdfOptions extends PrintOptions {
    paper?: PrintPaper;
}

export type Print = Plugin<PrintApi>;

export interface PrintApi {
    open(options?: PrintOptions): Promise<void>;
    printers(): Promise<{
        printers: Printer[];
    }>;
    send(options?: SendOptions): Promise<void>;
    toPdf(options?: PdfOptions): Promise<{
        file: FileRef;
    }>;
}

export interface PrintOptions {
    element?: Element | string;
    title?: string;
}

export interface PrintPaper {
    width: number;
    height: number;
    margin?: number;
}

export interface Printer {
    name: string;
    isDefault: boolean;
}

export interface SendOptions extends PdfOptions {
    printer?: string;
    copies?: number;
}

export declare const print: Print;
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
interface FileRef {
    url: string;
    mime: string;
    size: number;
}
```
