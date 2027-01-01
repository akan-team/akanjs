import { describe, expect, test } from "bun:test";
import { CutDocument } from "./cutDocument.fixture";

const { fetched, lineReturnsAfter, shown } = CutDocument;
CutDocument.use();

describe("a document whose line broke before its late part came", () => {
  test("is left alone as the line blinks, for the part may be on its way", async () => {
    await lineReturnsAfter(1_000);
    expect([shown(), fetched]).toEqual(["shell loading", []]);
  });

  test("gets the part as the line comes back, and asks for it once", async () => {
    await lineReturnsAfter(6_000);
    expect([shown(), fetched]).toEqual(["shell and its orders", ["/orders"]]);
    await lineReturnsAfter(60_000);
    expect(fetched).toEqual(["/orders"]);
  });
});
