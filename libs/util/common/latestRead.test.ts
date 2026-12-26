import { describe, expect, it } from "bun:test";
import { LatestRead } from "./latestRead";

describe("LatestRead", () => {
  it("ends the read before when another subject is asked for, and when nobody waits any more", () => {
    const reads = new LatestRead();
    const first = reads.next();
    expect(first.untilAnswered).toBe(true);
    expect(first.signal.aborted).toBe(false);
    const second = reads.next();
    expect([first.signal.aborted, second.signal.aborted]).toEqual([true, false]);
    reads.end();
    expect(second.signal.aborted).toBe(true);
  });
});
