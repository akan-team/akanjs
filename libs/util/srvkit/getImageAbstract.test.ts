import { describe, expect, test } from "bun:test";
import { crc32, deflateSync } from "node:zlib";

import { getImageAbstract } from "./getImageAbstract";
import { ImageDecodes } from "./imageDecodes";

const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, sum]);
};
const blackPng = (side: number) => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header[8] = 1;
  const pixels = deflateSync(Buffer.alloc((Math.ceil(side / 8) + 1) * side));
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", pixels), chunk("IEND", Buffer.alloc(0))]);
};

describe("getImageAbstract", () => {
  test("reads an ordinary image's size and placeholder", async () => {
    const { imageSize, abstractData } = await getImageAbstract(blackPng(64));
    expect(imageSize).toEqual([64, 64]);
    expect(abstractData).toStartWith("data:image/");
  });

  test("keeps the size of a small file that decodes to more than the budget, and does not decode it", async () => {
    const file = blackPng(12_000);
    expect(file.byteLength).toBeLessThan(30_000);
    expect(await getImageAbstract(file)).toEqual({ imageSize: [12_000, 12_000] });
  });

  test("returns nothing for bytes that are no image", async () => {
    expect(await getImageAbstract(Buffer.from("not an image"))).toEqual({});
  });
});

describe("ImageDecodes", () => {
  test("decodes side by side within the budget, the rest in turn, and goes on after one that fails", async () => {
    let held = 0;
    let most = 0;
    const share = ImageDecodes.maxPixels / 2;
    const decode = (fails: boolean) => async () => {
      held += share;
      most = Math.max(most, held);
      await Bun.sleep(1);
      held -= share;
      if (fails) throw new RangeError("undecodable");
      return share;
    };
    const runs = Array.from({ length: 7 }, (_, idx) => ImageDecodes.run(share, decode(idx === 1)));
    const settled = await Promise.allSettled(runs);
    expect(most).toBe(ImageDecodes.maxPixels);
    expect(settled.map(({ status }) => status)).toEqual(
      settled.map((_, idx) => (idx === 1 ? "rejected" : "fulfilled")),
    );
  });
});
