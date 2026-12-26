// Desktop: Vision on macOS, through the shell (native/desktop/src/barcode.rs). Windows and Linux are refused in the
// manifest.
import { checkBase64, checkObject, invalidArgs } from "../../../packages/core/src/args.ts";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { defineDesktopPlugin } from "../../../packages/desktop/src/plugin.ts";
import type { BarcodeApi, BarcodeFormat, BarcodeReadOptions } from "./index.ts";

//? Vision has no UPC-A: it is an EAN-13 with a zero in front, and is given back as one.
const SYMBOLOGIES: Readonly<Record<BarcodeFormat, readonly string[]>> = {
  aztec: ["Aztec"],
  codabar: ["Codabar"],
  code_39: ["Code39"],
  code_93: ["Code93"],
  code_128: ["Code128"],
  data_matrix: ["DataMatrix"],
  ean_8: ["EAN8"],
  ean_13: ["EAN13"],
  itf: ["I2of5", "ITF14"],
  pdf417: ["PDF417"],
  qr_code: ["QR"],
  upc_a: ["EAN13"],
  upc_e: ["UPCE"],
};
const PREFIX = "VNBarcodeSymbology";

const formatOf = (symbology: string) =>
  (Object.keys(SYMBOLOGIES) as BarcodeFormat[]).find((format) =>
    SYMBOLOGIES[format].includes(symbology.slice(PREFIX.length)),
  );

const checked = (options: BarcodeReadOptions) => {
  checkObject(options);
  const { picture, formats } = options;
  if (typeof picture !== "string" || picture === "") throw invalidArgs("picture must be a non-empty string");
  checkBase64(picture);
  if (!Array.isArray(formats) || !formats.length) throw invalidArgs("formats must name at least one format");
  for (const format of formats)
    if (!Object.hasOwn(SYMBOLOGIES, format)) throw invalidArgs(`formats: ${String(format)} is none of a barcode`);
  return { picture, symbologies: [...new Set(formats.flatMap((format) => SYMBOLOGIES[format]))] };
};

export default defineDesktopPlugin<BarcodeApi>({
  id: "barcode",
  methods: {
    async read(options, ctx) {
      const { picture, symbologies } = checked(options);
      const answer = await ctx.shell("barcode.read", {
        picture,
        symbologies: symbologies.map((name) => PREFIX + name),
      });
      const { codes } = answer as { codes: { symbology: string; value: string }[] };
      return {
        codes: codes.map(({ symbology, value }) => {
          const format = formatOf(symbology);
          if (!format) throw new AkanNativeError("INTERNAL", `Vision named a code ${symbology}`);
          return { value, format };
        }),
      };
    },
  },
});
