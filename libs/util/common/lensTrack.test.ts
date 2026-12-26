import { describe, expect, it } from "bun:test";
import { LensTrack } from "./lensTrack";

const slots = [
  { left: 4, top: 4, width: 40, height: 32 },
  { left: 46, top: 4, width: 96, height: 32 },
  { left: 144, top: 4, width: 52, height: 32 },
];

describe("LensTrack", () => {
  it("picks the slot a point falls in, whatever each slot's width", () => {
    expect(LensTrack.idxAt(slots, 20, 20)).toBe(0);
    expect(LensTrack.idxAt(slots, 130, 20)).toBe(1);
    expect(LensTrack.idxAt(slots, 150, 20)).toBe(2);
  });

  it("picks the nearest slot for a point in a gap or past either end", () => {
    expect(LensTrack.idxAt(slots, 45, 20)).toBe(0);
    expect(LensTrack.idxAt(slots, -30, 20)).toBe(0);
    expect(LensTrack.idxAt(slots, 400, 60)).toBe(2);
  });

  it("finds a slot on a wrapped second row", () => {
    const wrapped = [...slots, { left: 4, top: 40, width: 60, height: 32 }];
    expect(LensTrack.idxAt(wrapped, 30, 56)).toBe(3);
  });

  it("answers -1 with no slots", () => {
    expect(LensTrack.idxAt([], 10, 10)).toBe(-1);
  });

  it("counts a move as a drag only past the threshold", () => {
    expect(LensTrack.isDrag(10, 10, 14, 13)).toBe(false);
    expect(LensTrack.isDrag(10, 10, 20, 10)).toBe(true);
  });

  it("lands three quarters into the glide, never in the past", () => {
    expect(LensTrack.landInMs(1000, 260, 1000)).toBe(195);
    expect(LensTrack.landInMs(1000, 260, 1100)).toBe(95);
    expect(LensTrack.landInMs(1000, 260, 1500)).toBe(0);
  });
});
