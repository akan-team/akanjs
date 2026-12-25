import { describe, expect, it } from "bun:test";

import { CalendarRange } from "./calendarRange";

describe("CalendarRange", () => {
  it("reads a Seoul day key whatever the runtime zone", () => {
    expect(CalendarRange.dayKeyOf(new Date("2026-11-09T15:00:00Z"))).toBe("2026-11-10");
    expect(CalendarRange.dayKeyOf(new Date("2026-11-09T14:59:59Z"))).toBe("2026-11-09");
    expect(CalendarRange.startOf("2026-11-10").toISOString()).toBe("2026-11-09T15:00:00.000Z");
  });

  it("reads and writes a Seoul wall time whatever the runtime zone", () => {
    const at = CalendarRange.atOf("2026-11-10", "09:30");
    expect(at.toISOString()).toBe("2026-11-10T00:30:00.000Z");
    expect([CalendarRange.dayKeyOf(at), CalendarRange.timeLabelOf(at)]).toEqual(["2026-11-10", "09:30"]);
    expect(CalendarRange.atOf("2026-11-10", "23:59").toISOString()).toBe("2026-11-10T14:59:00.000Z");
  });

  it("starts a week on Monday and a month grid on the Monday on or before the first", () => {
    expect(CalendarRange.weekStartOf("2026-11-15")).toBe("2026-11-09");
    expect(CalendarRange.daysOf("week", "2026-11-10")).toEqual([
      "2026-11-09",
      "2026-11-10",
      "2026-11-11",
      "2026-11-12",
      "2026-11-13",
      "2026-11-14",
      "2026-11-15",
    ]);
    const month = CalendarRange.daysOf("month", "2026-11-20");
    expect([month.length, month[0], month.at(-1)]).toEqual([42, "2026-10-26", "2026-12-06"]);
  });

  it("windows a view inside the 62-day cap and steps by its own unit", () => {
    const { from, to } = CalendarRange.windowOf("month", "2026-11-20");
    expect((to.getTime() - from.getTime()) / 86_400_000).toBe(42);
    expect(CalendarRange.step("month", "2026-01-31", 1)).toBe("2026-02-01");
    expect(CalendarRange.step("week", "2026-11-10", -1)).toBe("2026-11-03");
  });

  it("runs a three-day and a four-week list view from the anchor day and steps by their length", () => {
    expect(CalendarRange.daysOf("3day", "2026-11-18")).toEqual(["2026-11-18", "2026-11-19", "2026-11-20"]);
    const list = CalendarRange.daysOf("list", "2026-11-18");
    expect([list.length, list[0], list.at(-1)]).toEqual([28, "2026-11-18", "2026-12-15"]);
    expect(CalendarRange.step("3day", "2026-11-18", 1)).toBe("2026-11-21");
    expect(CalendarRange.step("list", "2026-11-18", -1)).toBe("2026-10-21");
    expect(CalendarRange.viewOf("3day")).toBe("3day");
  });

  it("keeps only the weeks that hold a day of the shown month", () => {
    const weeks = CalendarRange.weeksOf(CalendarRange.daysOf("month", "2026-11-18"), "2026-11-18");
    expect([weeks.length, weeks[0][0], weeks.at(-1)?.[6]]).toEqual([6, "2026-10-26", "2026-12-06"]);
    const february = CalendarRange.weeksOf(CalendarRange.daysOf("month", "2027-02-10"), "2027-02-10");
    expect([february.length, february[0][0], february.at(-1)?.[6]]).toEqual([4, "2027-02-01", "2027-02-28"]);
  });

  it("lays every month in six weeks so the phone grid keeps one height", () => {
    const february = CalendarRange.sixWeeksOf("2027-02-01");
    expect([february.length, february[0][0], february.at(-1)?.[6]]).toEqual([6, "2027-02-01", "2027-03-14"]);
    expect(CalendarRange.sixWeeksOf("2026-11-01").flat().length).toBe(42);
  });

  it("spans one period either side of the shown one", () => {
    const week = CalendarRange.windowAround("week", "2026-11-18");
    expect([CalendarRange.dayKeyOf(week.from), CalendarRange.dayKeyOf(week.to)]).toEqual(["2026-11-09", "2026-11-30"]);
    const day = CalendarRange.windowAround("day", "2026-11-01");
    expect([CalendarRange.dayKeyOf(day.from), CalendarRange.dayKeyOf(day.to)]).toEqual(["2026-10-31", "2026-11-03"]);
  });

  it("splits a long window into pieces the range queries accept", () => {
    const pieces = CalendarRange.piecesOf(CalendarRange.windowAround("month", "2026-11-01"), 62);
    expect(pieces.map(({ from, to }) => [CalendarRange.dayKeyOf(from), CalendarRange.dayKeyOf(to)])).toEqual([
      ["2026-09-28", "2026-11-29"],
      ["2026-11-29", "2027-01-11"],
    ]);
    expect(CalendarRange.piecesOf(CalendarRange.windowOf("week", "2026-11-18"), 62)).toHaveLength(1);
  });

  it("reads a shown month as its first day and refuses anything else", () => {
    expect(CalendarRange.monthKeyOf("2026-12")).toBe("2026-12-01");
    expect(CalendarRange.monthKeyOf("2026-13")).toBeNull();
    expect(CalendarRange.monthKeyOf("2026-12-05")).toBeNull();
    expect(CalendarRange.monthKeyOf(undefined)).toBeNull();
  });

  it("refuses a malformed day key and falls back to the month view", () => {
    expect(CalendarRange.isDayKey("2026-02-30")).toBe(false);
    expect(CalendarRange.isDayKey("2026-02-28")).toBe(true);
    expect(CalendarRange.viewOf("year")).toBe("month");
  });

  it("finds a zone's midnight across a daylight-saving change", () => {
    const newYork = CalendarRange.zoneDayStartOf(new Date("2026-03-08T15:00:00Z"), "America/New_York");
    expect(newYork.toISOString()).toBe("2026-03-08T05:00:00.000Z");
    const nextDay = CalendarRange.zoneDayStartOf(new Date("2026-03-08T15:00:00Z"), "America/New_York", 1);
    expect(nextDay.toISOString()).toBe("2026-03-09T04:00:00.000Z");
    expect(CalendarRange.isTimeZone("Mars/Olympus")).toBe(false);
  });
});
