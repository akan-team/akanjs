import "../test/registerDom";
import { afterEach, describe, expect, test } from "bun:test";
import { act, useRef } from "react";
import { type OverlayPosition, useOverlayPosition } from "./overlayPosition";
import { mount } from "./testHelpers.fixture";

const visualViewport = Object.getOwnPropertyDescriptor(window, "visualViewport");
afterEach(() => {
  if (visualViewport) Object.defineProperty(window, "visualViewport", visualViewport);
  else Reflect.deleteProperty(window, "visualViewport");
});

const openPanel = () => {
  const shown: { position: OverlayPosition | null } = { position: null };
  const Panel = () => {
    const triggerRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    shown.position = useOverlayPosition({ opened: true, triggerRef, panelRef, align: "start" });
    return (
      <>
        <div
          ref={(node) => {
            triggerRef.current = node;
            if (node) node.getBoundingClientRect = () => new DOMRect(20, 300, 100, 40);
          }}
        />
        <div
          ref={(node) => {
            panelRef.current = node;
            if (node) Object.defineProperties(node, { offsetHeight: { value: 200 }, offsetWidth: { value: 100 } });
          }}
        />
      </>
    );
  };
  return { shown, ...mount(<Panel />) };
};

describe("useOverlayPosition", () => {
  test("moves a panel above its field when the on-screen keyboard covers the room below", () => {
    const keyboard = Object.assign(new EventTarget(), {
      scale: 1,
      offsetTop: 0,
      height: window.innerHeight,
    });
    Object.defineProperty(window, "visualViewport", { value: keyboard, configurable: true });
    const { shown, unmount } = openPanel();
    expect(shown.position).toMatchObject({ top: 344, above: false });

    keyboard.height = 400;
    act(() => void keyboard.dispatchEvent(new Event("resize")));
    expect(shown.position).toMatchObject({ top: 96, above: true });
    unmount();
  });

  test("leaves a panel where it is while the page is pinch-zoomed", () => {
    const zoom = Object.assign(new EventTarget(), { scale: 1, offsetTop: 0, height: window.innerHeight });
    Object.defineProperty(window, "visualViewport", { value: zoom, configurable: true });
    const { shown, unmount } = openPanel();
    Object.assign(zoom, { scale: 2, offsetTop: 310, height: window.innerHeight / 2 });
    act(() => void zoom.dispatchEvent(new Event("scroll")));
    expect(shown.position).toMatchObject({ top: 344, above: false });
    unmount();
  });
});
