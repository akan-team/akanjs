import { imageWidthFor, optimizedImageUrl } from "./optimizedImage";

export interface PictureBox {
  width?: number | string;
  height?: number | string;
  /** The size of the picture itself, where its record says so. */
  imageSize?: readonly number[];
}

/**
 * How many pixels wide a picture has to be for its box. `object-cover` draws one of another shape larger than the box
 * and cuts the rest, so the box alone does not say: a photo of 16:9 in a box of 9:16 is drawn three times as wide.
 */
export class PictureWidth {
  static readonly #settleMs = 100;

  /** Before the picture is there, by what the page says of it. A picture of unknown shape counts as a photo of 4:3. */
  static guess({ width, height, imageSize: [ownWidth, ownHeight] = [] }: PictureBox): number {
    const screen = window.innerWidth;
    const asked = PictureWidth.#pixelsOf(width, screen) || screen;
    const shown = Math.min(asked, screen);
    const tall = PictureWidth.#pixelsOf(height, 0) * (shown / asked);
    const shape = ownWidth && ownHeight ? ownWidth / ownHeight : 4 / 3;
    return Math.round(Math.max(shown, tall * shape) * window.devicePixelRatio);
  }

  /**
   * Follows a picture on the screen, and calls `onSharper` with the width its box needs once that copy has loaded: one
   * that does not come, such as without a connection, leaves the picture as it is.
   */
  static watch(
    image: HTMLImageElement,
    copy: { src: string; server: string; quality?: number },
    onSharper: (width: number) => void,
  ): () => void {
    let had = 0;
    let settling: Timer | undefined;
    let isLeft = false;
    const look = () => {
      had = Math.max(had, Number(/&w=(\d+)/.exec(image.currentSrc || image.src)?.[1] ?? 0));
      const width = imageWidthFor(PictureWidth.#needed(image));
      if (width <= had) return;
      had = width;
      const sharper = new window.Image();
      sharper.onload = () => {
        if (!isLeft) onSharper(width);
      };
      sharper.src = optimizedImageUrl({ ...copy, width });
    };
    const settle = () => {
      clearTimeout(settling);
      settling = setTimeout(look, PictureWidth.#settleMs);
    };
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(settle);
    resized?.observe(image);
    image.addEventListener("load", look);
    return () => {
      isLeft = true;
      clearTimeout(settling);
      resized?.disconnect();
      image.removeEventListener("load", look);
    };
  }

  static #needed(image: HTMLImageElement): number {
    const { clientWidth, clientHeight, naturalWidth, naturalHeight } = image;
    if (!naturalWidth || !naturalHeight) return 0;
    const byHeight = (clientHeight * naturalWidth) / naturalHeight;
    const isWhole = /contain|scale-down/.test(getComputedStyle(image).objectFit);
    const drawn = isWhole ? Math.min(clientWidth, byHeight) : Math.max(clientWidth, byHeight);
    return Math.round(drawn * window.devicePixelRatio);
  }

  static #pixelsOf(length: number | string | undefined, whole: number): number {
    const pixels = Number.parseFloat(String(length ?? 0));
    if (!Number.isFinite(pixels)) return 0;
    return /(%|vw)$/.test(String(length)) ? (pixels / 100) * whole : pixels;
  }
}
