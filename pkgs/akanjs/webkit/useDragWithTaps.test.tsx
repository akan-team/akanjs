import "../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

let useDragWithTaps: typeof import("./useDragWithTaps").useDragWithTaps;
//? The gesture library reads what the window supports as it loads, so it loads once there is one.
beforeAll(async () => {
  ({ useDragWithTaps } = await import("./useDragWithTaps"));
});

describe("useDragWithTaps", () => {
  let root: Root;
  let host: HTMLElement;
  let clicks: string[];
  let drags: number;

  const Area = () => {
    const bind = useDragWithTaps(
      ({ tap }) => {
        if (!tap) drags += 1;
      },
      { pointer: { capture: false } },
    );
    return (
      <div {...bind()}>
        <button type="button" id="plain" onClick={() => clicks.push("plain")} />
        <div onPointerDown={(event) => event.stopPropagation()} onTouchStart={(event) => event.stopPropagation()}>
          <button type="button" id="kept" onClick={() => clicks.push("kept")} />
        </div>
      </div>
    );
  };

  beforeEach(() => {
    clicks = [];
    drags = 0;
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    act(() => root.render(<Area />));
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const press = (id: string, moveX = 0) => {
    const target = document.getElementById(id);
    if (!target) throw new Error(`no #${id}`);
    const at = (type: string, clientX: number, buttons: number) =>
      new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, clientX, clientY: 10, buttons });
    act(() => {
      target.dispatchEvent(at("pointerdown", 10, 1));
      if (moveX) for (const part of [0.5, 1]) target.dispatchEvent(at("pointermove", 10 + moveX * part, 1));
      target.dispatchEvent(at("pointerup", 10 + moveX, 0));
      target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    });
  };

  test("a child that keeps its touches to itself takes a click before the area has seen any tap", () => {
    press("kept");
    expect(clicks).toEqual(["kept"]);
  });

  test("the click a drag ends in is dropped, and the next one of either child lands", () => {
    press("plain", 60);
    expect(drags).toBeGreaterThan(0);
    expect(clicks).toEqual([]);
    press("kept");
    press("plain");
    expect(clicks).toEqual(["kept", "plain"]);
  });
});
