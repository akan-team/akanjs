import { type Barcode, type BarcodeFormat, barcodeOf, pageDecoderName } from "./barcodeFormats";

export type PageDecoder = (picture: ImageData, formats: readonly BarcodeFormat[]) => Promise<Barcode[]>;

//? A UPC-E's text is the number it is short for; what is printed under its bars comes beside it.
const printedText = (text: string, extra: string) =>
  extra.includes('"UPCE"') ? (JSON.parse(extra) as { UPCE: string }).UPCE : text;

//? Handed over as bytes from a script of the app's own: by itself the package fetches this file from a public CDN.
const load = async (): Promise<PageDecoder> => {
  const [{ prepareZXingModule, readBarcodes }, { default: file }] = await Promise.all([
    import("zxing-wasm/reader"),
    import("zxing-wasm/reader/zxing_reader.wasm", { with: { type: "bytes" } }),
  ]);
  const wasmBinary = await new Blob([file]).arrayBuffer();
  await prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true });
  return async (picture, formats) => {
    const results = await readBarcodes(picture, { formats: formats.map(pageDecoderName) });
    return results.flatMap(({ text, format, extra }) => barcodeOf(format, printedText(text, extra), formats) ?? []);
  };
};

let loading: Promise<PageDecoder> | null = null;

export const loadPageDecoder = () =>
  (loading ??= load().catch((error: unknown) => {
    loading = null;
    throw error;
  }));
