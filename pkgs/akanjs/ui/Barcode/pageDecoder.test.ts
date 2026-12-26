import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";

import { type BarcodeFormat, barcodeFormats } from "./barcodeFormats";
import { blurred, drawnCode, flipped, shrunk, turned } from "./barcodePictures.fixture";
import { loadPageDecoder } from "./pageDecoder";

const texts: Record<BarcodeFormat, string> = {
  aztec: "gate 7, seat 12",
  codabar: "A40156B",
  code_39: "PART-1207",
  code_93: "PART-1207",
  code_128: "akan-000412",
  data_matrix: "lot 77/3",
  ean_8: "96385074",
  ean_13: "4006381333931",
  itf: "14006381333938",
  pdf417: "boarding pass 0042",
  qr_code: "https://example.com/t/8K2P",
  upc_a: "036000291452",
  upc_e: "01234565",
};

const fetched = spyOn(globalThis, "fetch").mockImplementation((() => {
  throw new TypeError("a request left the page");
}) as never);
beforeAll(async () => {
  await loadPageDecoder();
});
afterAll(() => {
  fetched.mockRestore();
});

const read = async (picture: ImageData, formats: readonly BarcodeFormat[]) =>
  await (
    await loadPageDecoder()
  )(picture, formats);

describe("the page decoder", () => {
  for (const format of barcodeFormats)
    test(`reads ${format}: as drawn, turned, upside down, blurred and small`, async () => {
      const drawn = await drawnCode(format, texts[format]);
      const pictures = {
        drawn,
        turned: turned(drawn),
        flipped: flipped(drawn),
        blurred: blurred(drawn),
        small: shrunk(drawn),
      };
      for (const [name, picture] of Object.entries(pictures))
        expect({ name, codes: await read(picture, [format]) }).toEqual({
          name,
          codes: [{ value: texts[format], format }],
        });
    });

  test("asks nobody outside the page for its file", () => {
    expect(fetched).not.toHaveBeenCalled();
  });

  test("names each code by the format asked for, and leaves the others out", async () => {
    const qr = await drawnCode("qr_code", texts.qr_code);
    expect(await read(qr, barcodeFormats)).toEqual([{ value: texts.qr_code, format: "qr_code" }]);
    expect(await read(qr, ["ean_13", "code_128"])).toEqual([]);
  });

  test("a UPC-A is one of its own where it is asked for, and an EAN-13 where it is not", async () => {
    const upc = await drawnCode("upc_a", texts.upc_a);
    expect(await read(upc, ["ean_13", "upc_a"])).toEqual([{ value: texts.upc_a, format: "upc_a" }]);
    expect(await read(upc, ["ean_13"])).toEqual([{ value: `0${texts.upc_a}`, format: "ean_13" }]);
  });

  test("finds nothing in an empty picture", async () => {
    const empty = { width: 320, height: 240, data: new Uint8ClampedArray(320 * 240 * 4).fill(200), colorSpace: "srgb" };
    expect(await read(empty as ImageData, barcodeFormats)).toEqual([]);
  });
});
