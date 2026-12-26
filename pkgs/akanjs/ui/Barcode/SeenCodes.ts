import type { Barcode } from "./barcodeFormats";

/** A code held before the camera is one code: it is new again after two seconds out of sight. */
export class SeenCodes {
  static readonly #outOfSightMs = 2000;
  readonly #lastSeen = new Map<string, number>();

  isNew({ format, value }: Barcode, now = Date.now()) {
    const key = `${format} ${value}`;
    const last = this.#lastSeen.get(key);
    this.#lastSeen.set(key, now);
    return last === undefined || now - last >= SeenCodes.#outOfSightMs;
  }
}
