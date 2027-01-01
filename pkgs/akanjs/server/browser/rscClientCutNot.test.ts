import { describe, expect, test } from "bun:test";
import { CutDocument } from "./cutDocument.fixture";

const { fetched, goesOn, lineReturnsAfter, settle, shown } = CutDocument;
CutDocument.use();

describe("a document whose late part is slow and no more", () => {
  test("calls off the page asked for in its place as it ends, and asks no more", async () => {
    const answer = Promise.withResolvers<void>();
    CutDocument.held = answer.promise;
    await lineReturnsAfter(6_000);
    expect([shown(), fetched]).toEqual(["shell loading", ["/orders"]]);
    await goesOn();
    expect(shown()).toBe("shell and its late orders");
    answer.resolve();
    await settle();
    await lineReturnsAfter(60_000);
    expect([shown(), fetched]).toEqual(["shell and its late orders", ["/orders"]]);
  });
});
