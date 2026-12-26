import { definePlugin } from "../../../packages/core/src/index.ts";

/** The names of the web's Shape Detection draft. */
export type BarcodeFormat =
  | "aztec"
  | "codabar"
  | "code_39"
  | "code_93"
  | "code_128"
  | "data_matrix"
  | "ean_8"
  | "ean_13"
  | "itf"
  | "pdf417"
  | "qr_code"
  | "upc_a"
  | "upc_e";

export interface BarcodeReadOptions {
  /** A picture, base64-encoded, in any form the system opens (JPEG, PNG). Its orientation tag is not looked at. */
  picture: string;
  formats: BarcodeFormat[];
}

export interface BarcodeCode {
  /** What the code says: a stranger's text. */
  value: string;
  /** A UPC-A comes as the `ean_13` it is, with a zero in front. */
  format: BarcodeFormat;
}

export interface BarcodeReadResult {
  codes: BarcodeCode[];
}

/**
 * Apple's own reader of barcodes, Vision, on iOS and macOS. `akanjs/ui/Barcode` asks it before it loads the page's
 * decoder. Android's system has none, nor have Windows and Linux: UNSUPPORTED there and on the web.
 */
export interface BarcodeApi {
  /** Every code in a picture, `[]` when it holds none. It needs no camera and asks for no permission. */
  read(options: BarcodeReadOptions): Promise<BarcodeReadResult>;
}

export const barcode = definePlugin<BarcodeApi>("barcode", { methods: ["read"] });
