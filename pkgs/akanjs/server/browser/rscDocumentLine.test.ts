import "../../test/registerDom";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { RscDocumentLine } from "./rscDocumentLine";

const start = Date.now();
const clock = spyOn(Date, "now").mockReturnValue(start);
const lineReturnsAt = (ms: number) => {
  clock.mockReturnValue(start + ms);
  window.dispatchEvent(new Event("online"));
};
const lineOf = () => {
  clock.mockReturnValue(start);
  const lost: string[] = [];
  return { line: new RscDocumentLine(() => lost.push("lost")), lost };
};
afterEach(() => void clock.mockReturnValue(start));

describe("RscDocumentLine", () => {
  test("keeps a line that came back before the page was drawn, and tells of it once", () => {
    const { line, lost } = lineOf();
    lineReturnsAt(6_000);
    expect(lost).toEqual([]);
    line.drawn();
    expect(lost).toEqual(["lost"]);
    lineReturnsAt(60_000);
    expect(lost).toEqual(["lost"]);
  });

  test("leaves a page alone that its document spoke to while it was being drawn", () => {
    const { line, lost } = lineOf();
    lineReturnsAt(6_000);
    line.heard();
    line.drawn();
    expect(lost).toEqual([]);
    line.end();
  });

  test("leaves nothing behind once the document has ended", () => {
    const { line, lost } = lineOf();
    lineReturnsAt(6_000);
    line.end();
    line.drawn();
    lineReturnsAt(60_000);
    expect(lost).toEqual([]);
  });
});
