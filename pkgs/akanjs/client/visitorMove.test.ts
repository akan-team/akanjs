import "../test/registerDom";
import { afterEach, describe, expect, test } from "bun:test";
import { VisitorMove } from "./visitorMove";

const during = <Result>(type: string, run: () => Result): Result => {
  Object.defineProperty(window, "event", { value: { type, isTrusted: true }, configurable: true });
  return run();
};

describe("a move made while a press is handled", () => {
  afterEach(() => {
    Reflect.deleteProperty(window, "event");
  });

  test("is of that press, on a link as on a button of the app's own", () => {
    const [own, onLink] = during("click", () => [VisitorMove.press, VisitorMove.make(() => VisitorMove.press)]);
    expect(own).not.toBeNull();
    expect(onLink).toBe(own);
  });

  test("stays the page's own where it was asked for before, and was held back", () => {
    expect(during("click", () => VisitorMove.as(null, () => VisitorMove.isPressed))).toBe(false);
  });

  test("stays of the earlier press where it was held back since then", () => {
    const earlier = {};
    expect(during("click", () => VisitorMove.as(earlier, () => VisitorMove.press))).toBe(earlier);
  });
});
