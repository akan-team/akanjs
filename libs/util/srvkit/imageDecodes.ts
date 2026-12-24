interface WaitingDecode {
  pixels: number;
  start: () => void;
}

//* Security: a decoded pixel takes 4 bytes whatever the file weighs, so a 31 KB upload can take a gigabyte. All the
//* decodes of this process share one budget of pixels; an image past the whole of it is not decoded.
export class ImageDecodes {
  static readonly maxPixels = 120_000_000;
  static readonly #waiting: WaitingDecode[] = [];
  static #held = 0;

  static async run<T>(pixels: number, decode: () => Promise<T>): Promise<T> {
    await new Promise<void>((start) => {
      ImageDecodes.#waiting.push({ pixels: Math.min(pixels, ImageDecodes.maxPixels), start });
      ImageDecodes.#startNext();
    });
    try {
      return await decode();
    } finally {
      ImageDecodes.#held -= Math.min(pixels, ImageDecodes.maxPixels);
      ImageDecodes.#startNext();
    }
  }

  static #startNext() {
    for (let next = ImageDecodes.#waiting[0]; next; next = ImageDecodes.#waiting[0]) {
      if (ImageDecodes.#held + next.pixels > ImageDecodes.maxPixels) return;
      ImageDecodes.#waiting.shift();
      ImageDecodes.#held += next.pixels;
      next.start();
    }
  }
}
