import { describe, expect, test } from "bun:test";

import { SwipeAction } from "./swipeAction";

describe("SwipeAction", () => {
  test("a drag is a swipe only close to horizontal, a diagonal stays a scroll", () => {
    expect(SwipeAction.axisOf(6, 5)).toBeNull();
    expect(SwipeAction.axisOf(12, 4)).toBe("x");
    expect(SwipeAction.axisOf(-12, 9)).toBe("x");
    expect(SwipeAction.axisOf(10, 9)).toBe("y");
    expect(SwipeAction.axisOf(3, -10)).toBe("y");
  });

  test("arms at a quarter of the row, held between a thumb's reach and a short drag", () => {
    expect(SwipeAction.armAt(358)).toBeCloseTo(89.5);
    expect(SwipeAction.armAt(200)).toBe(72);
    expect(SwipeAction.armAt(800)).toBe(108);
  });

  test("fires a held row a second swipe past where it rests", () => {
    expect(SwipeAction.fireAt(358)).toBeCloseTo(96 + 53.7);
    expect(SwipeAction.fireAt(200)).toBe(96 + 48);
    expect(SwipeAction.fireAt(800)).toBe(96 + 72);
    expect(SwipeAction.fireAt(358)).toBeGreaterThan(SwipeAction.armAt(358));
  });

  test("follows the finger up to the reach, then gives less with every pixel", () => {
    const width = 358;
    const reach = SwipeAction.armAt(width) + 48;
    expect(SwipeAction.offsetOf(60, width, true)).toBe(60);
    expect(SwipeAction.offsetOf(-reach, width, true)).toBeCloseTo(-reach);
    const far = SwipeAction.offsetOf(reach + 200, width, true);
    expect(far).toBeGreaterThan(reach);
    expect(far).toBeLessThan(reach + 64);
  });

  test("a held row reaches past the fire line before it gives", () => {
    const width = 358;
    const fire = SwipeAction.fireAt(width);
    expect(SwipeAction.offsetOf(fire, width, true, true)).toBe(fire);
    expect(SwipeAction.offsetOf(fire, width, true)).toBeLessThan(fire);
  });

  test("barely moves toward a side with no action", () => {
    expect(Math.abs(SwipeAction.offsetOf(-300, 358, false))).toBeLessThan(24);
    expect(SwipeAction.offsetOf(-300, 358, false)).toBeLessThan(0);
  });

  test("arms past the line and reads the face from the direction", () => {
    expect(SwipeAction.isArmed(96, 358)).toBe(true);
    expect(SwipeAction.isArmed(-80, 358)).toBe(false);
    expect(SwipeAction.faceOf(10)).toBe("start");
    expect(SwipeAction.faceOf(-10)).toBe("end");
    expect(SwipeAction.faceOf(0)).toBeNull();
  });

  test("a first swipe only ever holds the row open, never acts", () => {
    expect(SwipeAction.releaseOf(96, 0, 0, 358)).toBe("hold");
    expect(SwipeAction.releaseOf(-300, 0, 0, 358)).toBe("hold");
    expect(SwipeAction.releaseOf(80, 0, 0, 358)).toBe("close");
  });

  test("a first flick holds short of the line only when it moves the same way", () => {
    expect(SwipeAction.releaseOf(60, 0, 0.8, 358)).toBe("hold");
    expect(SwipeAction.releaseOf(60, 0, -0.8, 358)).toBe("close");
    expect(SwipeAction.releaseOf(30, 0, 1.2, 358)).toBe("close");
    expect(SwipeAction.releaseOf(80, 0, 0.2, 358)).toBe("close");
  });

  test("a second swipe the same way fires, a short one stays held", () => {
    const held = SwipeAction.holdPx;
    expect(SwipeAction.releaseOf(170, held, 0, 358)).toBe("fire");
    expect(SwipeAction.releaseOf(-170, -held, 0, 358)).toBe("fire");
    expect(SwipeAction.releaseOf(140, held, 0, 358)).toBe("hold");
    expect(SwipeAction.releaseOf(140, held, 0.8, 358)).toBe("fire");
    expect(SwipeAction.releaseOf(110, held, 0.8, 358)).toBe("hold");
  });

  test("a held row closes when pushed back or across", () => {
    const held = SwipeAction.holdPx;
    expect(SwipeAction.releaseOf(40, held, 0, 358)).toBe("close");
    expect(SwipeAction.releaseOf(50, held, -0.8, 358)).toBe("close");
    expect(SwipeAction.releaseOf(70, held, 0, 358)).toBe("hold");
    expect(SwipeAction.releaseOf(-10, held, 0, 358)).toBe("close");
  });
});
