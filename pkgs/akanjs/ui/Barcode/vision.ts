import { desktopPlatform, nativePlatform } from "akanjs/client";

import { UiError } from "../uiError";
import type { Barcode, BarcodeFormat } from "./barcodeFormats";

export type Vision = (canvas: HTMLCanvasElement, formats: readonly BarcodeFormat[]) => Promise<Barcode[]>;

//* What Vision reads in a camera's frame does not change between 0.5 and 0.9; the bytes to hand over double.
const jpegQuality = 0.7;

const jpegOf = async (canvas: HTMLCanvasElement) => {
  const picture = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", jpegQuality));
  if (!picture) throw new UiError("pictureNotRead", "the browser made no picture of the canvas");
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(picture);
  });
};

/** Apple's own reader in an iOS or macOS app that has the plugin `barcode`, else `null`. */
export const openVision = async (): Promise<Vision | null> => {
  if (nativePlatform() !== "ios" && desktopPlatform() !== "macos") return null;
  //? Loaded on first use: a static import puts @akanjs/native/core on every web page that scans.
  const { barcode } = await import("akanjs/client/native/barcode");
  if (!barcode.isSupported("read")) return null;
  return async (canvas, formats) =>
    (await barcode.read({ picture: await jpegOf(canvas), formats: [...formats] })).codes;
};
