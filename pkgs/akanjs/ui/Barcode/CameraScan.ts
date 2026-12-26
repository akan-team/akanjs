import { Logger } from "akanjs/common";

import type { Barcode, BarcodeFormat } from "./barcodeFormats";
import { BarcodeReader } from "./BarcodeReader";
import { SeenCodes } from "./SeenCodes";

/** `denied`: the person or the system said no. `missing`: there is no camera. `failed`: it is there and did not start. */
export type CameraProblem = "denied" | "missing" | "failed";

interface CameraScanOptions {
  video: HTMLVideoElement;
  formats: readonly BarcodeFormat[];
  onStart: (hasTorch: boolean) => void;
  onCode: (code: Barcode) => void;
  onProblem: (problem: CameraProblem) => void;
}

/** Not in every DOM typing, and only Chrome on a phone with a light fills it. */
interface PhoneCapabilities {
  torch?: boolean;
  focusMode?: string[];
}

const problemsByError: Record<string, CameraProblem> = {
  NotAllowedError: "denied",
  SecurityError: "denied",
  NotFoundError: "missing",
};

/** The camera of one mounted `<Scanner>`, from its start to its stop: shows it in `video` and reads what is in sight. */
export class CameraScan {
  static readonly #frameMs = 125;
  //? The first read also waits for the decoder's download, which is no reason to look away for as long again.
  static readonly #longestRestMs = 1000;
  static readonly #longestSide = 1024;
  readonly #options: CameraScanOptions;
  readonly #reader: BarcodeReader;
  readonly #seen = new SeenCodes();
  readonly #canvas = document.createElement("canvas");
  #track: MediaStreamTrack | null = null;
  #isStopped = false;

  static async hasCamera() {
    const devices = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
    if (!devices?.getUserMedia) return false;
    return (await devices.enumerateDevices()).some(({ kind }) => kind === "videoinput");
  }

  constructor(options: CameraScanOptions) {
    this.#options = options;
    this.#reader = new BarcodeReader(options.formats);
  }

  async start() {
    try {
      const stream = await this.#open();
      const [track] = stream.getVideoTracks();
      if (this.#isStopped || !track) return track?.stop();
      this.#track = track;
      track.addEventListener("ended", () => this.#fail("failed"));
      const { video, onStart } = this.#options;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      const { torch, focusMode } = (track.getCapabilities?.() ?? {}) as PhoneCapabilities;
      if (focusMode?.includes("continuous")) await this.#apply({ focusMode: "continuous" });
      if (this.#isStopped) return;
      onStart(!!torch);
      await this.#watch();
    } catch (error) {
      if (!(error instanceof DOMException)) Logger.error(`The scanner stopped: ${String(error)}`);
      this.#fail((error instanceof DOMException && problemsByError[error.name]) || "failed");
    }
  }

  stop() {
    this.#isStopped = true;
    this.#track?.stop();
    this.#track = null;
    this.#options.video.srcObject = null;
  }

  async setTorch(torch: boolean) {
    await this.#apply({ torch });
  }

  #fail(problem: CameraProblem) {
    if (this.#isStopped) return;
    this.stop();
    this.#options.onProblem(problem);
  }

  async #open() {
    const devices = navigator.mediaDevices;
    //? A page that is not on https has no `mediaDevices` at all.
    if (!devices?.getUserMedia) throw new DOMException("this page has no camera", "NotFoundError");
    return await devices.getUserMedia({
      video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
  }

  async #apply(setting: { torch: boolean } | { focusMode: string }) {
    await this.#track?.applyConstraints({ advanced: [setting as MediaTrackConstraintSet] }).catch(() => undefined);
  }

  async #watch() {
    while (!this.#isStopped) {
      const startedAt = performance.now();
      if (this.#draw()) for (const code of await this.#reader.read(this.#canvas)) this.#report(code);
      const took = performance.now() - startedAt;
      //? The page's decoder runs on the page's own thread: two thirds of the time stay the page's, however slow the device.
      const rest = this.#reader.isByVision ? 0 : Math.min(2 * took, CameraScan.#longestRestMs);
      await new Promise((resolve) => setTimeout(resolve, Math.max(CameraScan.#frameMs - took, rest)));
    }
  }

  #report(code: Barcode) {
    if (!this.#seen.isNew(code)) return;
    //? On its own, so what the app's handler throws is the app's error and not the end of the scan.
    queueMicrotask(() => {
      if (!this.#isStopped) this.#options.onCode(code);
    });
  }

  /** Draws the part of the picture the element shows, as `object-cover` cuts it; `false` while there is none. */
  #draw() {
    const { videoWidth, videoHeight, clientWidth, clientHeight, readyState } = this.#options.video;
    if (readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !videoWidth || !clientWidth || !clientHeight) return false;
    const perPixel = Math.min(videoWidth / clientWidth, videoHeight / clientHeight);
    const [width, height] = [clientWidth * perPixel, clientHeight * perPixel];
    const scale = Math.min(1, CameraScan.#longestSide / Math.max(width, height));
    this.#canvas.width = Math.round(width * scale);
    this.#canvas.height = Math.round(height * scale);
    const pen = this.#canvas.getContext("2d", { willReadFrequently: true });
    pen?.drawImage(
      this.#options.video,
      (videoWidth - width) / 2,
      (videoHeight - height) / 2,
      width,
      height,
      0,
      0,
      this.#canvas.width,
      this.#canvas.height,
    );
    return !!pen;
  }
}
