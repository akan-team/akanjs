import { describe, expect, test } from "bun:test";
import { act } from "react";
import { CutDocument } from "./cutDocument.fixture";

const { fetched, lineReturnsAfter, settle, shown } = CutDocument;
CutDocument.use();

const move = async (href: string) => {
  await act(async () => await globalThis.__AKAN_RSC_NAVIGATE__?.(href));
  await settle();
};

describe("a page cut in the middle that was left before the line came back", () => {
  test("leaves the page that is there alone, and is read anew by whoever comes back to it", async () => {
    await move("/news");
    await lineReturnsAfter(6_000);
    expect([shown(), fetched]).toEqual(["/news", ["/news"]]);
    await move("/orders");
    expect([shown(), fetched]).toEqual(["shell and its orders", ["/news", "/orders"]]);
  });
});
