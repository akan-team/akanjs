import { describe, expect, test } from "bun:test";

import { FaultBuffer, type FaultRow } from "./faultBuffer";

const row = (message: string): FaultRow => ({
  kind: "error",
  name: "TypeError",
  message,
  place: "/channel",
  code: "",
  num: 1,
});

describe("FaultBuffer", () => {
  test("one cause goes out at once, then as a count five minutes later", () => {
    const buffer = new FaultBuffer();
    buffer.add(row("a"), 0);
    expect(buffer.take(0).map(({ num }) => num)).toEqual([1]);
    for (let at = 0; at < 60_000; at += 10) buffer.add(row("a"), at);
    expect(buffer.take(60_000)).toEqual([]);
    expect(buffer.take(FaultBuffer.againMs).map(({ num }) => num)).toEqual([FaultBuffer.maxNum]);
  });

  test("a page that breaks in ever new ways for an hour sends no more than its share", () => {
    const buffer = new FaultBuffer();
    let sendNum = 0;
    const causes = new Set<string>();
    for (let at = 0; at < 3_599_000; at += 500) {
      buffer.add(row(`cause ${at}`), at);
      const rows = buffer.take(at);
      if (rows.length) sendNum += 1;
      for (const { message } of rows) causes.add(message);
    }
    expect(sendNum).toBeLessThanOrEqual(FaultBuffer.sendsPerHour);
    expect(causes.size).toBeLessThanOrEqual(FaultBuffer.causesPerHour);
  });

  test("the next hour starts with a new share, and what was not told yet is told", () => {
    const buffer = new FaultBuffer();
    for (let idx = 0; idx < 20; idx += 1) buffer.add(row(`cause ${idx}`), idx);
    expect(buffer.take(100)).toHaveLength(FaultBuffer.causesPerHour);
    buffer.add(row("later"), 3_700_000);
    expect(buffer.take(3_700_000).map(({ message }) => message)).toEqual(["later"]);
  });

  test("a page that is leaving tells its last count without waiting", () => {
    const buffer = new FaultBuffer();
    buffer.add(row("a"), 0);
    buffer.take(0);
    buffer.add(row("a"), 1_000);
    expect(buffer.take(1_000)).toEqual([]);
    expect(buffer.take(1_000, true).map(({ num }) => num)).toEqual([1]);
  });
});
