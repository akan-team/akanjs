import "../../test/registerDom";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Attachment, maxAttachmentBytes } from "./attachment";
import { SmallerPhoto } from "./smallerPhoto";

const megabyte = 1024 * 1024;
const original = {
  getContext: HTMLCanvasElement.prototype.getContext,
  toBlob: HTMLCanvasElement.prototype.toBlob,
  createImageBitmap: globalThis.createImageBitmap,
};
let decoded: string[] = [];
let drawn: string[] = [];

/** A browser in which every file is a picture of `size`, and each redrawn one weighs what `weigh` says. */
const drawing = (size: [width: number, height: number] | null, weigh: (type: string) => number) => {
  globalThis.createImageBitmap = (async (file: File) => {
    decoded.push(file.name);
    if (!size) throw new DOMException("The source image could not be decoded.", "InvalidStateError");
    return { width: size[0], height: size[1], close: () => undefined };
  }) as unknown as typeof createImageBitmap;
  HTMLCanvasElement.prototype.getContext = function () {
    return { fillRect: () => undefined, drawImage: () => undefined };
  } as unknown as typeof original.getContext;
  HTMLCanvasElement.prototype.toBlob = function (callback, type = "image/png") {
    drawn.push(`${this.width}×${this.height} ${type}`);
    callback(new Blob([new Uint8Array(weigh(type))], { type }));
  };
};
const fileOf = (name: string, type: string, bytes: number) => new File([new Uint8Array(bytes)], name, { type });
const sentOf = async (file: File, perFileBytes?: number) => {
  const sent = await Attachment.read(file, undefined, { perFileBytes });
  return Attachment.failure(sent) ? sent : [sent.mimeType, Attachment.bytesOf(sent)];
};

beforeEach(() => {
  decoded = [];
  drawn = [];
});
afterEach(() => {
  HTMLCanvasElement.prototype.getContext = original.getContext;
  HTMLCanvasElement.prototype.toBlob = original.toBlob;
  globalThis.createImageBitmap = original.createImageBitmap;
});

describe("a photo for the agent", () => {
  test("over the limit, is sent as large as a model reads it", async () => {
    drawing([4000, 3000], () => megabyte);
    expect(await sentOf(fileOf("photo.jpg", "image/jpeg", 6 * megabyte))).toEqual(["image/jpeg", megabyte]);
    expect(await sentOf(fileOf("tall.heic", "image/heic", 2 * megabyte))).toEqual(["image/jpeg", megabyte]);
    expect(drawn).toEqual([`${SmallerPhoto.maxEdge}×1932 image/jpeg`, `${SmallerPhoto.maxEdge}×1932 image/jpeg`]);
  });

  test("is sent byte for byte when it is small, or no larger than a model reads it", async () => {
    drawing([2000, 1500], () => 10);
    expect(await sentOf(fileOf("small.jpg", "image/jpeg", megabyte))).toEqual(["image/jpeg", megabyte]);
    expect(decoded).toEqual([]);
    expect(await sentOf(fileOf("fits.png", "image/png", 2 * megabyte))).toEqual(["image/png", 2 * megabyte]);
    expect([decoded, drawn]).toEqual([["fits.png"], []]);
  });

  test("a screenshot stays a PNG, unless only a JPEG of it fits", async () => {
    const file = fileOf("screen.png", "image/png", 5 * megabyte);
    drawing([2000, 1500], (type) => (type === "image/png" ? 3 : 1) * megabyte);
    expect(await sentOf(file)).toEqual(["image/png", 3 * megabyte]);
    expect(await sentOf(file, 2 * megabyte)).toEqual(["image/jpeg", megabyte]);
  });

  test("the file itself is weighed where the browser cannot draw it, or drew nothing smaller", async () => {
    drawing(null, () => 1);
    expect(await sentOf(fileOf("photo.heic", "image/heic", maxAttachmentBytes + 1))).toBe("tooLarge");
    expect(await sentOf(fileOf("photo.heic", "image/heic", 2 * megabyte))).toEqual(["image/heic", 2 * megabyte]);
    drawing([4000, 3000], () => 3 * megabyte);
    expect(await sentOf(fileOf("dense.webp", "image/webp", 2 * megabyte))).toEqual(["image/webp", 2 * megabyte]);
  });

  test("leaves a GIF, whose movement a redraw would lose", async () => {
    drawing([4000, 3000], () => 1);
    expect(await sentOf(fileOf("loop.gif", "image/gif", 2 * megabyte))).toEqual(["image/gif", 2 * megabyte]);
    expect(await sentOf(fileOf("loop.gif", "image/gif", maxAttachmentBytes + 1))).toBe("tooLarge");
    expect(decoded).toEqual([]);
  });
});
