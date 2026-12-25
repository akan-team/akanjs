"use client";
import { useEffect, useRef } from "react";

import { type Barcode, type BarcodeFormat, barcodeFormats } from "./barcodeFormats";
import { BarcodeReader } from "./BarcodeReader";
import { CameraScan } from "./CameraScan";

export interface BarcodeOptions {
  /** The codes to read, all of them when left out. Naming the ones you print is faster and misreads less. */
  formats?: readonly BarcodeFormat[];
}

/** Reads codes without a component of your own: `scan` with the camera over the whole page, `read` in a picture. */
export const useBarcode = () => {
  const closeRef = useRef<(() => void) | null>(null);
  const isMounted = useRef(false);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      //? React refuses to unmount a root while it is still at work on another one.
      queueMicrotask(() => closeRef.current?.());
    };
  }, []);

  /** Whether this device has a camera the page can ask for. */
  const isSupported = async () => await CameraScan.isSupported();

  /** The first code the camera sees, or `null` when the person closed the screen. */
  const scan = async ({ formats }: BarcodeOptions = {}): Promise<Barcode | null> => {
    const [{ createRoot }, { ScanScreen }] = await Promise.all([import("react-dom/client"), import("./ScanScreen")]);
    if (!isMounted.current) return null;
    closeRef.current?.();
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

  return { isSupported, scan, read };
};
