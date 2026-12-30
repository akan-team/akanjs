import { describe, expect, test } from "bun:test";
import { ImageMark } from "./imageMark";

const onePixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const gifFrame = "21f9040100000000" + "2c00000000010001000000" + "020244010000";
const gifOf = (frames: number) =>
  Buffer.from(`474946383961010001008000 00000000ffffff${gifFrame.repeat(frames)}3b`.replace(" ", ""), "hex");
const acTL = Buffer.from("000000086163544c000000020000000000000000", "hex");

describe("what a picture is, told as its bytes pass", () => {
  const pictures: [name: string, picture: () => Promise<Buffer> | Buffer, contentType: string, animated: boolean][] = [
    ["a still GIF", () => gifOf(1), "image/gif", false],
    ["an animated GIF", () => gifOf(2), "image/gif", true],
    ["a still PNG", () => onePixel, "image/png", false],
    [
      "an animated PNG",
      () => Buffer.concat([onePixel.subarray(0, 33), acTL, onePixel.subarray(33)]),
      "image/png",
      true,
    ],
    ["a WebP", async () => Buffer.from(await new Bun.Image(onePixel).resize(200).webp().bytes()), "image/webp", false],
    ["an SVG", () => Buffer.from(`<svg>${" ".repeat(400)}</svg>`), "image/svg+xml", false],
    ["text", () => Buffer.from("hello"), "text/plain", false],
    ["nothing", () => Buffer.alloc(0), "text/plain", false],
  ];

  test.each(pictures)("%s, in pieces of any size", async (_, picture, contentType, animated) => {
    const buffer = await picture();
    const facts = ImageMark.factsOf(buffer, "text/plain");
    expect(facts).toMatchObject({ contentType, animated, bytes: buffer.length });
    for (const size of [1, 2, 3, 7, 11, 255, 300]) {
      const mark = new ImageMark("text/plain");
      for (let at = 0; at < buffer.length; at += size) mark.take(buffer.subarray(at, at + size));
      expect(mark.end()).toEqual(facts);
    }
  });
});
