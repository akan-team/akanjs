import { expect, test } from "bun:test";

import type { Barcode } from "./barcodeFormats";
import { SeenCodes } from "./SeenCodes";

const ticket: Barcode = { format: "qr_code", value: "8K2P" };

test("a code held before the camera for five seconds is one code", () => {
  const seen = new SeenCodes();
  const news = Array.from({ length: 41 }, (_, frame) => seen.isNew(ticket, frame * 125)).filter(Boolean);
  expect(news).toHaveLength(1);
});

test("it is new again after two seconds out of sight, and not before", () => {
  const seen = new SeenCodes();
  expect([0, 1999, 3998, 5998].map((at) => seen.isNew(ticket, at))).toEqual([true, false, false, true]);
});

test("another text, or the same text in another kind of code, is another code", () => {
  const seen = new SeenCodes();
  seen.isNew(ticket, 0);
  expect(seen.isNew({ ...ticket, value: "8K2Q" }, 10)).toBe(true);
  expect(seen.isNew({ ...ticket, format: "aztec" }, 10)).toBe(true);
});
