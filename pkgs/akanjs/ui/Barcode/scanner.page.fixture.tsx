"use client";
import { registerClientRuntime } from "akanjs/client";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { Barcode } from "./barcodeFormats";
import { Scanner } from "./Scanner";
import { useBarcode } from "./useBarcode";

interface ScanState {
  scanned: string[];
  answers: (string | null)[];
  denials: number;
  isSupported: boolean | null;
  cameras: string[];
}

declare global {
  var scanState: ScanState;
  var readPicture: (dataUrl: string) => Promise<Barcode[] | string>;
}

const l = Object.assign((key: string) => key, { trans: (translation: Record<string, string>) => translation.en });
registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), msg: {}, fetch: {} } as never);

globalThis.scanState = { scanned: [], answers: [], denials: 0, isSupported: null, cameras: [] };
const tracks: MediaStreamTrack[] = [];
const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
navigator.mediaDevices.getUserMedia = async (constraints) => {
  const refusal = new URL(location.href).searchParams.get("refusal");
  if (refusal) throw new DOMException("", refusal);
  const stream = await open(constraints);
  tracks.push(...stream.getVideoTracks());
  return stream;
};
Object.defineProperty(scanState, "cameras", { enumerable: true, get: () => tracks.map((track) => track.readyState) });

const Page = () => {
  const [isOpen, setOpen] = useState(false);
  const { isSupported, scan, read } = useBarcode();
  globalThis.readPicture = async (dataUrl) =>
    await read(await (await fetch(dataUrl)).blob()).catch((error: { code: string }) => error.code);
  return (
    <>
      <button
        type="button"
        id="toggle"
        onClick={() => {
          setOpen(!isOpen);
          void isSupported().then((answer) => Object.assign(scanState, { isSupported: answer }));
        }}
      >
        camera
      </button>
      <button
        type="button"
        id="scan"
        onClick={() => {
          void scan({ formats: ["qr_code"] }).then((code) => scanState.answers.push(code && code.value));
        }}
      >
        scan
      </button>
      {isOpen ? (
        <div id="scanner" style={{ width: 390, height: 500 }}>
          <Scanner
            className="size-full"
            formats={["qr_code"]}
            onScan={({ value }) => scanState.scanned.push(value)}
            onDenied={() => {
              scanState.denials += 1;
            }}
          />
        </div>
      ) : null}
    </>
  );
};

createRoot(document.body.appendChild(document.createElement("div"))).render(<Page />);
