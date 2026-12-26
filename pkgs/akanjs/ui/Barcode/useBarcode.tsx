"use client";
import { usePageActivity, usePageLocation } from "akanjs/webkit";
import { useEffect, useRef } from "react";

import { type Barcode, type BarcodeFormat, barcodeFormats } from "./barcodeFormats";
import { BarcodeReader } from "./BarcodeReader";
import { CameraScan } from "./CameraScan";
import { scanOnIos } from "./scanOnIos";

export interface BarcodeOptions {
  /** The codes to read, all of them when left out. Naming the ones you print is faster and misreads less. */
  formats?: readonly BarcodeFormat[];
}

/** Reads codes without a component of your own: `scan` with the camera over the whole page, `read` in a picture. */
export const useBarcode = () => {
  const closeRef = useRef<(() => void) | null>(null);
  const pageRef = useRef<string | null>(null);
  const { pathname } = usePageLocation();
  const activity = usePageActivity();
  const page = activity === "prev" || activity === "hidden" ? null : pathname;
  //? The screen is a root of its own, which hears nothing of the page: neither the next one over it nor its end.
  useEffect(() => {
    pageRef.current = page;
    return () => {
      pageRef.current = null;
      //? React refuses to unmount a root while it is still at work on another one.
      queueMicrotask(() => closeRef.current?.());
    };
  }, [page]);

  /** Whether this device has a camera the page can ask for. */
  const hasCamera = async () => await CameraScan.hasCamera();

  /** The first code the camera sees, or `null` when the person closed the screen or another page came. */
  const scan = async ({ formats = barcodeFormats }: BarcodeOptions = {}): Promise<Barcode | null> => {
    const { current: openedOn } = pageRef;
    if (openedOn === null) return null;
    closeRef.current?.();
    const closing = new AbortController();
    const abort = () => closing.abort();
    closeRef.current = abort;
    const found = await scanOnIos(formats, closing.signal);
    if (found !== undefined) return found;
    const [{ createRoot }, { ScanScreen }] = await Promise.all([import("react-dom/client"), import("./ScanScreen")]);
    if (closing.signal.aborted || pageRef.current !== openedOn) return null;
    return await new Promise((resolve) => {
      const host = document.body.appendChild(document.createElement("div"));
      const root = createRoot(host);
      const done = (code: Barcode | null) => {
        if (closeRef.current === close) closeRef.current = null;
        root.unmount();
        host.remove();
        resolve(code);
      };
      const close = () => done(null);
      closeRef.current = close;
      root.render(<ScanScreen formats={formats} onDone={done} />);
    });
  };

  /** Every code in a picture, `[]` when it holds none. It needs no camera and asks for no permission. */
  const read = async (picture: Blob, { formats = barcodeFormats }: BarcodeOptions = {}) =>
    await new BarcodeReader(formats).readPicture(picture);

  return { hasCamera, scan, read };
};
