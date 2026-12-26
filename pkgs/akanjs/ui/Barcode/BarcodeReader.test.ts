import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { installMockHost, type MockHost } from "@akanjs/native/core/testing";

import type { BarcodeFormat } from "./barcodeFormats";
import { drawnCode } from "./barcodePictures.fixture";

const qr = await drawnCode("qr_code", "from the page decoder");
const canvas = {
  width: qr.width,
  height: qr.height,
  getContext: () => ({ getImageData: () => qr }),
  toBlob: (done: BlobCallback) => done(new Blob(["a small jpeg"])),
} as unknown as HTMLCanvasElement;

const detected = { formats: [] as string[], calls: 0 };
const installDetector = (known: string[], detect: () => Promise<{ rawValue: string; format: string }[]>) => {
  class BarcodeDetector {
    static getSupportedFormats = async () => known;
    constructor({ formats }: { formats: string[] }) {
      detected.formats = formats;
    }
    detect = async () => {
      detected.calls += 1;
      return await detect();
    };
  }
  Object.assign(globalThis, { BarcodeDetector });
};
type Read = (args: unknown) => { codes: { value: string; format: BarcodeFormat }[] };
let host: MockHost | null = null;
const installVision = (platform: "ios" | "macos" | "android", read?: Read) => {
  Object.assign(globalThis, {
    FileReader: class {
      result = "";
      onload: (() => void) | null = null;
      readAsDataURL(blob: Blob) {
        void blob.text().then((text) => {
          this.result = `data:image/jpeg;base64,${btoa(text)}`;
          this.onload?.();
        });
      }
    },
  });
  host = installMockHost({ platform, plugins: read ? { barcode: { methods: { read } } } : {} });
};
const fromPage = [{ value: "from the page decoder", format: "qr_code" as BarcodeFormat }];

//? Whether the detector failed is kept for the page's life, so each test takes the module anew.
let BarcodeReader: typeof import("./BarcodeReader").BarcodeReader;
let visit = 0;
beforeEach(async () => {
  Object.assign(detected, { formats: [], calls: 0 });
  visit += 1;
  ({ BarcodeReader } = (await import(`./BarcodeReader?visit=${visit}`)) as typeof import("./BarcodeReader"));
});
afterEach(() => {
  Reflect.deleteProperty(globalThis, "BarcodeDetector");
  Reflect.deleteProperty(globalThis, "FileReader");
  host?.uninstall();
  host = null;
  mock.restore();
});

describe("BarcodeReader", () => {
  test("takes the browser's detector where it knows the formats", async () => {
    installDetector(["qr_code", "ean_13"], async () => [{ rawValue: "from the browser", format: "qr_code" }]);
    expect(await new BarcodeReader(["qr_code"]).read(canvas)).toEqual([
      { value: "from the browser", format: "qr_code" },
    ]);
    expect(detected.formats).toEqual(["qr_code"]);
  });

  test("decodes in the page where the browser has no detector, or not for every format", async () => {
    expect(await new BarcodeReader(["qr_code"]).read(canvas)).toEqual(fromPage);
    installDetector(["ean_13"], async () => []);
    expect(await new BarcodeReader(["ean_13", "qr_code"]).read(canvas)).toEqual(fromPage);
    expect(detected.calls).toBe(0);
  });

  test("a detector that fails once is not asked again on this page", async () => {
    installDetector(["qr_code"], () => Promise.reject(new TypeError("no Play services")));
    expect(await new BarcodeReader(["qr_code"]).read(canvas)).toEqual(fromPage);
    expect(await new BarcodeReader(["qr_code"]).read(canvas)).toEqual(fromPage);
    expect(detected.calls).toBe(1);
  });

  test("reads a UPC-A with a detector that only knows it as an EAN-13", async () => {
    installDetector(["ean_13"], async () => [
      { rawValue: "0036000291452", format: "ean_13" },
      { rawValue: "4006381333931", format: "ean_13" },
    ]);
    expect(await new BarcodeReader(["upc_a"]).read(canvas)).toEqual([{ value: "036000291452", format: "upc_a" }]);
    expect(detected.formats).toEqual(["ean_13"]);
  });

  test("asks Vision in an iOS or macOS app that has the plugin", async () => {
    for (const platform of ["ios", "macos"] as const) {
      const asked: unknown[] = [];
      installVision(platform, (args) => {
        asked.push(args);
        return { codes: [{ value: "0036000291452", format: "ean_13" }] };
      });
      const reader = new BarcodeReader(["upc_a", "qr_code"]);
      expect(reader.isByVision).toBe(false);
      expect(await reader.read(canvas)).toEqual([{ value: "036000291452", format: "upc_a" }]);
      expect(reader.isByVision).toBe(true);
      expect(asked).toEqual([{ picture: btoa("a small jpeg"), formats: ["upc_a", "qr_code"] }]);
      host?.uninstall();
    }
  });

  test("decodes in the page of an app without the plugin, and on Android", async () => {
    installVision("ios");
    expect(await new BarcodeReader(["qr_code"]).read(canvas)).toEqual(fromPage);
    host?.uninstall();
    installVision("android", () => ({ codes: [] }));
    expect(await new BarcodeReader(["qr_code"]).read(canvas)).toEqual(fromPage);
  });

  test("Vision that fails once is not asked again on this page", async () => {
    let calls = 0;
    installVision("ios", () => {
      calls += 1;
      throw new Error("Vision did not read the picture");
    });
    const reader = new BarcodeReader(["qr_code"]);
    expect(await reader.read(canvas)).toEqual(fromPage);
    expect(await new BarcodeReader(["qr_code"]).read(canvas)).toEqual(fromPage);
    expect([calls, reader.isByVision]).toEqual([1, false]);
  });

  test("a picture lies on white, so a code on a transparent ground is seen", async () => {
    const drawn: unknown[][] = [];
    const pen = {
      fillStyle: "",
      fillRect: (...box: number[]) => drawn.push(["fill", pen.fillStyle, ...box]),
      drawImage: (_: unknown, ...box: number[]) => drawn.push(["picture", ...box]),
      getImageData: () => qr,
    };
    Object.assign(globalThis, {
      createImageBitmap: async () => ({ width: 300, height: 200, close: () => undefined }),
      document: { createElement: () => ({ getContext: () => pen }) },
    });
    try {
      expect(await new BarcodeReader(["qr_code"]).readPicture(new Blob(["png"]))).toEqual(fromPage);
    } finally {
      Reflect.deleteProperty(globalThis, "createImageBitmap");
      Reflect.deleteProperty(globalThis, "document");
    }
    expect(drawn).toEqual([
      ["fill", "#fff", 0, 0, 300, 200],
      ["picture", 0, 0, 300, 200],
    ]);
  });

  test("a file that is no picture is refused by name", async () => {
    Object.assign(globalThis, { createImageBitmap: () => Promise.reject(new DOMException("", "InvalidStateError")) });
    await expect(new BarcodeReader(["qr_code"]).readPicture(new Blob(["text"]))).rejects.toMatchObject({
      code: "pictureNotRead",
    });
    Reflect.deleteProperty(globalThis, "createImageBitmap");
  });
});
