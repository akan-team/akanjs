//* The names of the web's Shape Detection draft.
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

const pageDecoderNames = {
  aztec: "Aztec",
  codabar: "Codabar",
  code_39: "Code39",
  code_93: "Code93",
  code_128: "Code128",
  data_matrix: "DataMatrix",
  ean_8: "EAN8",
  ean_13: "EAN13",
  itf: "ITF",
  pdf417: "PDF417",
  qr_code: "QRCode",
  upc_a: "UPCA",
  upc_e: "UPCE",
} as const satisfies Record<BarcodeFormat, string>;

export interface Barcode {
  /** What the code says: a stranger's text, so check it before anything opens or fetches it. */
  value: string;
  format: BarcodeFormat;
}

export const barcodeFormats = Object.keys(pageDecoderNames) as BarcodeFormat[];

export const pageDecoderName = (format: BarcodeFormat) => pageDecoderNames[format];

/** A code as either decoder named it, or `null` when it is none of `formats`. */
export const barcodeOf = (name: string, value: string, formats: readonly BarcodeFormat[]): Barcode | null => {
  //? UPC-A is EAN-13 with a leading zero, and a decoder may name it either way.
  if (formats.includes("upc_a") && /^0\d{12}$/.test(value) && ["ean_13", "upc_a", "EAN13", "UPCA"].includes(name))
    return { value: value.slice(1), format: "upc_a" };
  const format = formats.find((format) => format === name || pageDecoderNames[format] === name);
  return format ? { value, format } : null;
};
