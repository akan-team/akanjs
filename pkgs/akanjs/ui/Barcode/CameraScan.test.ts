import { afterEach, expect, mock, test } from "bun:test";

const readMs = 100;
class SlowReader {
  static reads = { vision: 0, page: 0 };
  readonly isByVision: boolean;
  constructor([format]: readonly string[]) {
    this.isByVision = format === "qr_code";
  }
  async read() {
    SlowReader.reads[this.isByVision ? "vision" : "page"] += 1;
    await Bun.sleep(readMs);
    return [];
  }
}
mock.module("./BarcodeReader", () => ({ BarcodeReader: SlowReader }));

const track = { addEventListener: () => undefined, stop: () => undefined };
const canvas = { getContext: () => ({ drawImage: () => undefined }) };
Object.assign(globalThis, {
  document: { createElement: () => canvas },
  HTMLMediaElement: { HAVE_CURRENT_DATA: 2 },
});
Object.defineProperty(navigator, "mediaDevices", {
  configurable: true,
  value: { getUserMedia: async () => ({ getVideoTracks: () => [track] }) },
});
const video = () =>
  ({
    videoWidth: 1280,
    videoHeight: 720,
    clientWidth: 390,
    clientHeight: 500,
    readyState: 4,
    play: async () => undefined,
  }) as unknown as HTMLVideoElement;

const { CameraScan } = await import("./CameraScan");

afterEach(() => {
  for (const name of ["document", "HTMLMediaElement"]) Reflect.deleteProperty(globalThis, name);
  Reflect.deleteProperty(navigator, "mediaDevices");
  mock.restore();
});

test("a slow read by Vision is not rested from, one in the page is, and neither comes more than eight times a second", async () => {
  const quiet = { onStart: () => undefined, onCode: () => undefined, onProblem: () => undefined };
  const scans = (["qr_code", "ean_13"] as const).map(
    (format) => new CameraScan({ video: video(), formats: [format], ...quiet }),
  );
  for (const scan of scans) void scan.start();
  await Bun.sleep(1450);
  for (const scan of scans) scan.stop();
  const { vision, page } = SlowReader.reads;
  expect(vision).toBeLessThanOrEqual(12);
  expect(page).toBeLessThanOrEqual(5);
  expect(vision).toBeGreaterThan(page * 1.5);
});
