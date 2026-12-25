import "../test/registerDom";
import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { Err } from "./err";
import { isUnreachable } from "./isUnreachable";
import { LineReturn } from "./lineReturn";

describe("LineReturn", () => {
  let runs = 0;
  let line: LineReturn;
  beforeEach(() => {
    jest.useFakeTimers();
    runs = 0;
    line = new LineReturn(() => (runs += 1), { jitter: 0, timedAttempts: 3 });
  });
  afterEach(() => {
    line.settle();
    jest.useRealTimers();
  });

  test("runs what is owed after a wait that doubles, then only once the line or the tab is back", () => {
    for (const wait of [1_000, 2_000, 4_000]) {
      line.owe();
      jest.advanceTimersByTime(wait - 1);
      expect(line.owed).toBe(true);
      jest.advanceTimersByTime(1);
      expect(line.owed).toBe(false);
    }
    expect(runs).toBe(3);

    line.owe();
    jest.advanceTimersByTime(3_600_000);
    expect(runs).toBe(3);
    window.dispatchEvent(new Event("online"));
    expect(runs).toBe(4);
    line.owe();
    jest.advanceTimersByTime(1_000);
    expect(runs).toBe(5);
  });

  test("owes one run however often it is asked, and none once settled", () => {
    line.owe();
    line.owe();
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
    expect(runs).toBe(1);
    line.owe();
    line.settle();
    window.dispatchEvent(new Event("online"));
    jest.advanceTimersByTime(60_000);
    expect(runs).toBe(1);
  });
});

describe("isUnreachable", () => {
  test("tells a failure nothing was learned from apart from the app's own answer", () => {
    expect(isUnreachable(new Err("base.error.serverUnreachable"))).toBe(true);
    expect(isUnreachable(new Err("base.error.serverUnavailable"))).toBe(true);
    expect(isUnreachable(new Err("note.error.notFound"))).toBe(false);
    expect(isUnreachable(new TypeError("x is not a function"))).toBe(false);
    expect(isUnreachable(null)).toBe(false);
  });
});
