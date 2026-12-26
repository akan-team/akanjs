# `akanjs/client/native/barcode`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface BarcodeApi {
    read(options: BarcodeReadOptions): Promise<BarcodeReadResult>;
}

export interface BarcodeCode {
    value: string;
    format: BarcodeFormat;
}

export type BarcodeFormat = "aztec" | "codabar" | "code_128" | "code_39" | "code_93" | "data_matrix" | "ean_13" | "ean_8" | "itf" | "pdf417" | "qr_code" | "upc_a" | "upc_e";

export interface BarcodeReadOptions {
    picture: string;
    formats: BarcodeFormat[];
}

export interface BarcodeReadResult {
    codes: BarcodeCode[];
}

export declare const barcode: import("akanjs/client/native.ts").Plugin<BarcodeApi, Record<never, never>>;
```
