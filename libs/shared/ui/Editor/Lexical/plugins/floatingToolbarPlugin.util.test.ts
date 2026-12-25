import { describe, expect, it } from "bun:test";

import { toolbarTopOf } from "./floatingToolbarPlugin.util";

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
