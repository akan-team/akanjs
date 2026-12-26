/**
 * A photo as large as a model reads it, redrawn in the browser. A phone's photo is 12 megapixels or more, which the
 * provider shrinks after the upload, or the chat refuses for its bytes.
 */
export class SmallerPhoto {
  /** The longest edge Claude takes in, from 4.7 on; earlier models shrink it further themselves. */
  static readonly maxEdge = 2576;
  static readonly quality = 0.85;
  /** A file up to this size is sent byte for byte. */
  static readonly keptBytes = 1024 * 1024;

  //? Redrawn, a GIF would lose its movement and an SVG its text.
  static readonly #types = /^image\/(?:jpeg|png|webp|hei[cf]|avif|bmp)$/;

  /** `null` where the file itself is what to send: small enough already, or nothing this browser can draw. */
  static async of(file: File, mimeType: string, maxBytes: number): Promise<Blob | null> {
    if (file.size <= Math.min(SmallerPhoto.keptBytes, maxBytes) || !SmallerPhoto.#types.test(mimeType)) return null;
    if (typeof createImageBitmap !== "function") return null;
    const photo = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
    if (!photo) return null;
    try {
      return await SmallerPhoto.#redrawn(photo, file, mimeType, maxBytes);
    } finally {
      photo.close();
    }
  }

  static async #redrawn(photo: ImageBitmap, file: File, mimeType: string, maxBytes: number): Promise<Blob | null> {
    const scale = Math.min(1, SmallerPhoto.maxEdge / Math.max(photo.width, photo.height));
    if (scale === 1 && file.size <= maxBytes) return null;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(photo.width * scale));
    canvas.height = Math.max(1, Math.round(photo.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.imageSmoothingQuality = "high";
    //? A PNG is a screenshot more often than a photo, and its letters stay sharper as one.
    const asPng = mimeType === "image/png" ? await SmallerPhoto.#drawn(photo, canvas, context, "image/png") : null;
    const drawn =
      asPng && asPng.size <= maxBytes ? asPng : await SmallerPhoto.#drawn(photo, canvas, context, "image/jpeg");
    return drawn && (drawn.size < file.size || file.size > maxBytes) ? drawn : null;
  }

  static async #drawn(
    photo: ImageBitmap,
    canvas: HTMLCanvasElement,
    context: CanvasRenderingContext2D,
    type: "image/png" | "image/jpeg",
  ): Promise<Blob | null> {
    if (type === "image/jpeg") {
      // JPEG has no alpha channel: a transparent pixel left unfilled encodes as black.
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(photo, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => canvas.toBlob(resolve, type, SmallerPhoto.quality));
  }
}
