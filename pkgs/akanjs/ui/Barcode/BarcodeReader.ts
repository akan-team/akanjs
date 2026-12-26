import { UiError } from "../uiError";
import { type Barcode, type BarcodeFormat, barcodeOf } from "./barcodeFormats";
import { loadPageDecoder } from "./pageDecoder";
import { openVision, type Vision } from "./vision";

interface Detector {
  detect(source: HTMLCanvasElement): Promise<{ rawValue: string; format: string }[]>;
}

interface DetectorClass {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
}

//? A small code in a large photo is lost once the photo is scaled down, and a large one is found faster in a small one.
const pictureSides = [1600, 4096];

const isSeeThrough = ({ data }: ImageData) => {
  for (let alpha = 3; alpha < data.length; alpha += 4) if (data[alpha] !== 255) return true;
  return false;
};

/**
 * Finds codes in a drawn picture: with the browser's own detector where it reads every format asked for, then with Vision
 * in Apple's apps, else in the page.
 */
export class BarcodeReader {
  //? On Android the detector may lean on Play services, so it can be there and still fail at every call.
  static #isDetectorBroken = false;
  static #isVisionBroken = false;
  readonly #formats: readonly BarcodeFormat[];
  #detector: Promise<Detector | null> | null = null;
  #vision: Promise<Vision | null> | null = null;
  #isByVision = false;

  constructor(formats: readonly BarcodeFormat[]) {
    this.#formats = formats;
  }

  /** Whether Vision read the last picture, which takes none of the page's own time. */
  get isByVision() {
    return this.#isByVision;
  }

  async read(canvas: HTMLCanvasElement): Promise<Barcode[]> {
    const found = (await this.#detect(canvas)) ?? (await this.#look(canvas));
    if (found) return found;
    const pen = canvas.getContext("2d", { willReadFrequently: true });
    if (!pen) return [];
    const decode = await loadPageDecoder();
    return await decode(pen.getImageData(0, 0, canvas.width, canvas.height), this.#formats);
  }

  async readPicture(file: Blob): Promise<Barcode[]> {
    const picture = await createImageBitmap(file, { imageOrientation: "from-image" }).catch((cause: unknown) => {
      throw new UiError("pictureNotRead", "this file is no picture the browser can show", { cause });
    });
    try {
      const longest = Math.max(picture.width, picture.height);
      const canvas = document.createElement("canvas");
      let isTransparent = file.type === "image/jpeg" ? false : null;
      for (const side of pictureSides.filter((side, index) => !index || longest > (pictureSides[index - 1] ?? 0))) {
        const scale = Math.min(1, side / longest);
        canvas.width = Math.max(1, Math.round(picture.width * scale));
        canvas.height = Math.max(1, Math.round(picture.height * scale));
        const box = [0, 0, canvas.width, canvas.height] as const;
        const pen = canvas.getContext("2d", { willReadFrequently: true });
        if (!pen) return [];
        //? A decoder sees a transparent ground as black: a black code needs white under it, and a white one is lost on that.
        pen.fillStyle = "#fff";
        pen.fillRect(...box);
        pen.drawImage(picture, ...box);
        const codes = await this.read(canvas);
        if (codes.length) return codes;
        if (isTransparent === false) continue;
        pen.clearRect(...box);
        pen.drawImage(picture, ...box);
        isTransparent ??= isSeeThrough(pen.getImageData(...box));
        const bare = isTransparent ? await this.read(canvas) : [];
        if (bare.length) return bare;
      }
      return [];
    } finally {
      picture.close();
    }
  }

  async #detect(canvas: HTMLCanvasElement): Promise<Barcode[] | null> {
    if (BarcodeReader.#isDetectorBroken) return null;
    try {
      this.#detector ??= this.#openDetector();
      const detector = await this.#detector;
      if (!detector) return null;
      const codes = await detector.detect(canvas);
      return codes.flatMap(({ rawValue, format }) => barcodeOf(format, rawValue, this.#formats) ?? []);
    } catch {
      BarcodeReader.#isDetectorBroken = true;
      return null;
    }
  }

  async #look(canvas: HTMLCanvasElement): Promise<Barcode[] | null> {
    if (BarcodeReader.#isVisionBroken) return null;
    try {
      this.#vision ??= openVision();
      const look = await this.#vision;
      if (!look) return null;
      const codes = await look(canvas, this.#formats);
      this.#isByVision = true;
      return codes.flatMap(({ value, format }) => barcodeOf(format, value, this.#formats) ?? []);
    } catch {
      BarcodeReader.#isVisionBroken = true;
      this.#isByVision = false;
      return null;
    }
  }

  async #openDetector(): Promise<Detector | null> {
    const { BarcodeDetector } = globalThis as { BarcodeDetector?: DetectorClass };
    if (!BarcodeDetector) return null;
    const known = await BarcodeDetector.getSupportedFormats();
    const formats = this.#formats.map((format) => (format === "upc_a" && !known.includes(format) ? "ean_13" : format));
    if (!formats.every((format) => known.includes(format))) return null;
    return new BarcodeDetector({ formats: [...new Set(formats)] });
  }
}
