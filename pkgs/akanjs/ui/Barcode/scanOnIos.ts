import { nativePlatform } from "akanjs/client";

import { type Barcode, type BarcodeFormat, barcodeOf } from "./barcodeFormats";

/**
 * What the scan screen of iOS read, or `null` once it is closed. `undefined` where the page has to open its own: outside
 * an iOS app that has the plugin `barcode`, on a phone without that screen, or once the camera was refused.
 */
export const scanOnIos = async (
  formats: readonly BarcodeFormat[],
  signal: AbortSignal,
): Promise<Barcode | null | undefined> => {
  if (nativePlatform() !== "ios") return undefined;
  const { barcode } = await import("akanjs/client/native/barcode");
  if (!barcode.isSupported("scan")) return undefined;
  try {
    const { code } = await barcode.scan({ formats: [...formats] }, { signal });
    return code && barcodeOf(code.format, code.value, formats);
  } catch {
    return signal.aborted ? null : undefined;
  }
};
