# `akanjs/ui/Barcode`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface Barcode {
    value: string;
    format: BarcodeFormat;
}

export type BarcodeFormat = "aztec" | "codabar" | "code_128" | "code_39" | "code_93" | "data_matrix" | "ean_13" | "ean_8" | "itf" | "pdf417" | "qr_code" | "upc_a" | "upc_e";

export interface BarcodeOptions {
    formats?: readonly BarcodeFormat[];
}

export declare const Scanner: ({ className, formats, onScan, onDenied, children }: ScannerProps) => import("react").JSX.Element;

export interface ScannerProps {
    className?: string;
    formats?: readonly BarcodeFormat[];
    onScan: (code: Barcode) => void;
    onDenied?: () => void;
    children?: ReactNode;
}

export declare const useBarcode: () => {
    isSupported: () => Promise<boolean>;
    scan: ({ formats }?: BarcodeOptions) => Promise<Barcode | null>;
    read: (picture: Blob, { formats }?: BarcodeOptions) => Promise<Barcode[]>;
};
```
