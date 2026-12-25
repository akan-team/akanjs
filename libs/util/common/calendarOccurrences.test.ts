import { describe, expect, it } from "bun:test";

import { CalendarOccurrences, type CalendarSeriesLike } from "./calendarOccurrences";
import { cpuClock } from "./cpuClock.spec";

const seriesOf = (patch: Partial<CalendarSeriesLike> & { id: string }): CalendarSeriesLike => ({
  startAt: new Date("2026-11-03T01:00:00Z"),
  endAt: new Date("2026-11-03T02:00:00Z"),
  timeZone: "Asia/Seoul",
  rrule: null,
  exDates: [],
  status: "confirmed",
  recurringEvent: null,
  originalStartAt: null,
  ...patch,
});
const from = new Date("2026-11-09T15:00:00Z");
const to = new Date("2026-11-23T15:00:00Z");

describe("CalendarOccurrences", () => {
  it("names an occurrence by its series and original start, and reads the name back", () => {
    const at = new Date("2026-11-10T01:00:00Z");
    const instanceId = CalendarOccurrences.instanceIdOf("e1", at);
    expect(instanceId).toBe("e1_2026-11-10T01:00:00.000Z");
    expect(CalendarOccurrences.parseInstanceId(instanceId)).toEqual({ eventId: "e1", originalStartAt: at });
    expect(CalendarOccurrences.parseInstanceId("e1")).toEqual({ eventId: "e1", originalStartAt: null });
  });

  it("treats the end as exclusive at the range boundaries", () => {
    const touching = seriesOf({
      id: "a",
      startAt: new Date("2026-11-09T14:00:00Z"),
      endAt: new Date("2026-11-09T15:00:00Z"),
    });
    const crossing = seriesOf({
      id: "b",
      startAt: new Date("2026-11-09T14:30:00Z"),
      endAt: new Date("2026-11-09T15:30:00Z"),
    });
    const atEnd = seriesOf({ id: "c", startAt: to, endAt: new Date(to.getTime() + 3_600_000) });
    expect(
      CalendarOccurrences.expand([touching, crossing, atEnd], [], from, to).map((item) => item.instanceId),
    ).toEqual(["b"]);
  });

  it("expands a weekly series, drops a removed date and a cancelled exception, and moves an edited one", () => {
    const weekly = seriesOf({
      id: "w",
      rrule: "FREQ=WEEKLY;BYDAY=TU",
      exDates: [new Date("2026-11-17T01:00:00Z")],
    });
    const moved = seriesOf({
      id: "x1",
      recurringEvent: "w",
      originalStartAt: new Date("2026-11-10T01:00:00Z"),
      startAt: new Date("2026-11-11T05:00:00Z"),
      endAt: new Date("2026-11-11T06:00:00Z"),
    });
    const list = CalendarOccurrences.expand([weekly], [moved], from, to);
    expect(list.map((item) => [item.instanceId, item.startAt.toISOString(), item.exceptionId])).toEqual([
      ["w_2026-11-10T01:00:00.000Z", "2026-11-11T05:00:00.000Z", "x1"],
    ]);
    const cancelled = { ...moved, status: "cancelled" };
    expect(CalendarOccurrences.expand([weekly], [cancelled], from, to)).toEqual([]);
  });

  it("shows only the first occurrence of a rule it cannot read", () => {
    const odd = seriesOf({
      id: "o",
      rrule: "FREQ=HOURLY",
      startAt: new Date("2026-11-10T01:00:00Z"),
      endAt: new Date("2026-11-10T02:00:00Z"),
    });
    const [only, ...rest] = CalendarOccurrences.expand([odd], [], from, to);
    expect([only?.instanceId, only?.unsupportedRule, rest.length]).toEqual(["o_2026-11-10T01:00:00.000Z", true, 0]);
  });

  it("ends a counted series at its last occurrence and leaves an endless one open", () => {
    const start = new Date("2026-11-03T01:00:00Z");
    const end = new Date("2026-11-03T02:00:00Z");
    expect(CalendarOccurrences.seriesEndOf("FREQ=WEEKLY;COUNT=3", start, end, "Asia/Seoul")?.toISOString()).toBe(
      "2026-11-17T02:00:00.000Z",
    );
    expect(CalendarOccurrences.seriesEndOf("FREQ=WEEKLY", start, end, "Asia/Seoul")).toBeNull();
    expect(CalendarOccurrences.seriesEndOf(null, start, end, "Asia/Seoul")).toBe(end);
  });

  it("finds the end of a series that seldom or never comes round without holding the server", () => {
    const [startAt, endAt] = [new Date("2026-01-06T01:00:00Z"), new Date("2026-01-06T02:00:00Z")];
    const everyWeekday = Array.from({ length: 53 }, (_, idx) =>
      ["SU", "MO", "TU", "WE", "TH", "FR", "SA"].map((day) => `${idx + 1}${day}`),
    ).flat();
    const cpuMs = cpuClock();
    for (const rrule of ["FREQ=YEARLY;BYMONTHDAY=1;BYDAY=53MO;COUNT=5", "FREQ=DAILY;INTERVAL=7;BYDAY=MO;COUNT=5"])
      expect(CalendarOccurrences.seriesEndOf(rrule, startAt, endAt, "UTC")).toEqual(endAt);
    for (const rrule of [
      "FREQ=YEARLY;BYDAY=53MO;COUNT=5000",
      `FREQ=YEARLY;BYMONTHDAY=31;BYDAY=${everyWeekday.join(",")};COUNT=5000`,
      "FREQ=MONTHLY;BYMONTHDAY=29;BYDAY=5MO;COUNT=5000",
    ])
      expect(CalendarOccurrences.seriesEndOf(rrule, startAt, endAt, "UTC")?.getUTCFullYear()).toBeGreaterThan(2500);
    expect(cpuMs()).toBeLessThan(1_000);
  });

  it("splits a counted series so the two halves keep the total", () => {
    const split = CalendarOccurrences.splitRule(
      "FREQ=WEEKLY;COUNT=5",
      new Date("2026-11-03T01:00:00Z"),
      "Asia/Seoul",
      new Date("2026-11-17T01:00:00Z"),
    );
    expect(split).toEqual({ head: "FREQ=WEEKLY;UNTIL=20261117T005959Z", tail: "FREQ=WEEKLY;COUNT=3" });
  });
});
