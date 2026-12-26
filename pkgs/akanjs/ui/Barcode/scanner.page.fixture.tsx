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
  hasCamera: boolean | null;
  cameras: string[];
}

declare global {
  var scanState: ScanState;
  var readPicture: (dataUrl: string) => Promise<Barcode[] | string>;
  /** What a camera sees that the page has to draw itself: the code for two seconds, then nothing for three. */
  var cameraCode: { width: number; height: number; data: string } | undefined;
}

const l = Object.assign((key: string) => key, { trans: (translation: Record<string, string>) => translation.en });
registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), msg: {}, fetch: {} } as never);

globalThis.scanState = { scanned: [], answers: [], denials: 0, hasCamera: null, cameras: [] };
const tracks: MediaStreamTrack[] = [];
const openDrawn = ({ width, height, data }: NonNullable<typeof cameraCode>) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 480 });
  const pen = canvas.getContext("2d");
  const pixels = Uint8ClampedArray.from(atob(data), (letter) => letter.charCodeAt(0));
  const openedAt = Date.now();
  setInterval(() => {
    if (!pen) return;
    pen.fillStyle = "#aaa";
    pen.fillRect(0, 0, 640, 480);
    if ((Date.now() - openedAt) % 5000 < 2000)
      pen.putImageData(new ImageData(pixels, width, height), (640 - width) >> 1, (480 - height) >> 1);
  }, 100);
  return canvas.captureStream(10);
};
const open = async (constraints?: MediaStreamConstraints) => {
  const stream = await openCamera(constraints);
  if (!globalThis.cameraCode) return stream;
  for (const track of stream.getTracks()) track.stop();
  return openDrawn(globalThis.cameraCode);
};
const openCamera = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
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
  const { hasCamera, scan, read } = useBarcode();
  globalThis.readPicture = async (dataUrl) =>
    await read(await (await fetch(dataUrl)).blob()).catch((error: { code: string }) => error.code);
  return (
    <>
      <button
        type="button"
        id="toggle"
        onClick={() => {
          setOpen(!isOpen);
          void hasCamera().then((answer) => Object.assign(scanState, { hasCamera: answer }));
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
