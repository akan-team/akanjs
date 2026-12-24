import "../test/registerDom";
import { afterEach, describe, expect, test } from "bun:test";
import { PageLeave } from "./pageLeave";

const showAs = (visibilityState: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { value: visibilityState, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
};

afterEach(() => {
  Reflect.deleteProperty(document, "visibilityState");
});

describe("PageLeave", () => {
  test("every part that still holds a change writes when the page is left or hidden, until it lets go", () => {
    const written: string[] = [];
    const stops = ["draft", "chat"].map((name) => PageLeave.on(() => written.push(name)));

    showAs("visible");
    expect(written).toEqual([]);
    showAs("hidden");
    expect(written.splice(0)).toEqual(["draft", "chat"]);
    window.dispatchEvent(new Event("pagehide"));
    expect(written.splice(0)).toEqual(["draft", "chat"]);

    stops[0]?.();
    window.dispatchEvent(new Event("pagehide"));
    expect(written).toEqual(["chat"]);
    stops[1]?.();
  });

  test("a write that lets go while it runs does not keep the next one from running", () => {
    const written: string[] = [];
    const stop = PageLeave.on(() => {
      written.push("first");
      stop();
    });
    const stopSecond = PageLeave.on(() => written.push("second"));
    window.dispatchEvent(new Event("pagehide"));
    expect(written).toEqual(["first", "second"]);
    stopSecond();
  });
});
