import { describe, expect, it } from "bun:test";

import { TimeSpan } from "./timeSpan";

const at = (hhmm: string) => new Date(`2026-11-10T${hhmm}:00Z`);
const span = (start: string, end: string) => ({ startAt: at(start), endAt: at(end) });
const window = span("10:00", "11:00");

describe("TimeSpan", () => {
  it("does not overlap a span that ends as the other starts, or starts as it ends, either way round", () => {
    for (const pointInclusive of [false, true]) {
      expect(TimeSpan.overlaps(span("09:00", "10:00"), window, { pointInclusive })).toBe(false);
      expect(TimeSpan.overlaps(span("11:00", "12:00"), window, { pointInclusive })).toBe(false);
      expect(TimeSpan.overlaps(window, span("09:00", "10:00"), { pointInclusive })).toBe(false);
      expect(TimeSpan.overlaps(window, span("11:00", "12:00"), { pointInclusive })).toBe(false);
    }
  });

  it("overlaps a span sharing any instant, either way round", () => {
    for (const pointInclusive of [false, true]) {
      expect(TimeSpan.overlaps(span("09:00", "10:01"), window, { pointInclusive })).toBe(true);
      expect(TimeSpan.overlaps(span("10:59", "12:00"), window, { pointInclusive })).toBe(true);
      expect(TimeSpan.overlaps(window, span("09:00", "10:01"), { pointInclusive })).toBe(true);
      expect(TimeSpan.overlaps(span("10:15", "10:45"), window, { pointInclusive })).toBe(true);
      expect(TimeSpan.overlaps(span("09:00", "12:00"), window, { pointInclusive })).toBe(true);
    }
  });

  it("finds a zero-length span only strictly inside by default", () => {
    expect(TimeSpan.overlaps(span("10:00", "10:00"), window)).toBe(false);
    expect(TimeSpan.overlaps(span("10:30", "10:30"), window)).toBe(true);
    expect(TimeSpan.overlaps(span("11:00", "11:00"), window)).toBe(false);
  });

  it("puts a zero-length span where it starts when point inclusive, its start in and its end out", () => {
    const pointInclusive = true;
    expect(TimeSpan.overlaps(span("10:00", "10:00"), window, { pointInclusive })).toBe(true);
    expect(TimeSpan.overlaps(span("10:30", "10:30"), window, { pointInclusive })).toBe(true);
    expect(TimeSpan.overlaps(span("11:00", "11:00"), window, { pointInclusive })).toBe(false);
    expect(TimeSpan.overlaps(span("09:59", "09:59"), window, { pointInclusive })).toBe(false);
    expect(TimeSpan.overlaps(span("10:00", "09:00"), window, { pointInclusive })).toBe(true);
  });
});
