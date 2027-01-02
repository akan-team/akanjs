import "../test/registerDom";
import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { langTurnOptions } from "./langTurn";

const tops: Record<string, number> = { shown: 64, far: 4000, passed: -400, under: 64 };
document.body.innerHTML = Object.keys(tops)
  .map((id) => `<div${id === "under" ? " inert" : ""}><h2 id="${id}">${id}</h2></div>`)
  .join("");
const rects = spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
  return new DOMRect(0, tops[this.id] ?? 0, 100, 20);
});
const drawn = spyOn(Element.prototype, "getClientRects").mockImplementation(
  () => [new DOMRect()] as unknown as DOMRectList,
);
afterAll(() => {
  rects.mockRestore();
  drawn.mockRestore();
});

describe("a page turned to another language", () => {
  test.each(["", "far", "passed", "gone", "under"])("stays where it is scrolled to, at #%s", (hash) => {
    expect(langTurnOptions(hash)).toEqual({ scrollToTop: false, staysInPlace: true });
  });

  test("is opened at the section of its address again where that is on screen", () => {
    expect(langTurnOptions("shown")).toBeUndefined();
  });
});
