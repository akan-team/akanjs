import { describe, expect, it } from "bun:test";

import { isLinkKey, toolbarTopOf } from "./floatingToolbarPlugin.util";

describe("toolbarTopOf", () => {
  const midScreen = { top: 300, bottom: 320 };

  it("stands above a selection made with a mouse, and under one at the top of the screen", () => {
    expect(toolbarTopOf(midScreen, false)).toBeLessThan(midScreen.top);
    expect(toolbarTopOf({ top: 20, bottom: 40 }, false)).toBeGreaterThan(40);
  });

  it("stays under a selection made by touch, where iOS keeps the room above for its own menu", () => {
    expect(toolbarTopOf(midScreen, true)).toBeGreaterThan(midScreen.bottom);
  });
});

describe("isLinkKey", () => {
  const press = (key: string, code: string, metaKey = true) => ({ key, code, metaKey, ctrlKey: false });

  it("goes by the letter, wherever the layout puts it", () => {
    expect(isLinkKey(press("k", "KeyK"))).toBe(true);
    expect(isLinkKey(press("K", "KeyK"))).toBe(true);
    expect(isLinkKey(press("k", "KeyV"))).toBe(true);
    expect(isLinkKey(press("t", "KeyK"))).toBe(false);
  });

  it("goes by the key's place when an input method names no Latin letter", () => {
    expect(isLinkKey(press("ㅏ", "KeyK"))).toBe(true);
    expect(isLinkKey(press("Process", "KeyK"))).toBe(true);
    expect(isLinkKey(press("ㅓ", "KeyJ"))).toBe(false);
  });

  it("needs the command key", () => {
    expect(isLinkKey(press("k", "KeyK", false))).toBe(false);
  });
});
