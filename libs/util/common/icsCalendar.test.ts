import { describe, expect, it } from "bun:test";
import { IcsCalendar, type IcsEvent } from "./icsCalendar";

const at = (iso: string) => new Date(iso);
const octetsOf = (text: string) => new TextEncoder().encode(text).length;
const eventOf = (patch: Partial<IcsEvent> = {}): IcsEvent => ({
  uid: "series-1@shop.example",
  sequence: 0,
  stampAt: at("2026-11-10T00:00:00Z"),
  summary: "Weekly sync",
  description: "",
  location: "",
  status: "confirmed",
  isPrivate: false,
  isTransparent: false,
  allDay: false,
  startAt: at("2026-12-01T01:00:00Z"),
  endAt: at("2026-12-01T02:00:00Z"),
  timeZone: "Asia/Seoul",
  rrule: null,
  exDates: [],
  recurrenceId: null,
  ...patch,
});
const unfold = (ics: string) => ics.replace(/\r\n /g, "");
const linesOf = (ics: string) => unfold(ics).split("\r\n");

describe("IcsCalendar", () => {
  it("escapes backslash, semicolon, comma and line breaks, and drops control characters", () => {
    expect(IcsCalendar.escapeText("a\\b;c,d\r\ne\nf\u0007g\th")).toBe("a\\\\b\\;c\\,d\\ne\\nfg\th");
  });

  it("folds at 75 octets, continues with one space, and never splits a multibyte character", () => {
    const ascii = `SUMMARY:${"a".repeat(200)}`;
    const folded = IcsCalendar.foldLine(ascii).split("\r\n");
    expect(folded.map(octetsOf)).toEqual([75, 75, 60]);
    expect(folded.slice(1).every((line) => line.startsWith(" "))).toBe(true);
    const korean = `SUMMARY:${"회의실예약".repeat(20)}😀끝`;
    const parts = IcsCalendar.foldLine(korean).split("\r\n");
    expect(parts.every((line) => octetsOf(line) <= 75)).toBe(true);
    expect(parts.map((line, idx) => (idx ? line.slice(1) : line)).join("")).toBe(korean);
    expect(parts.every((line) => !line.includes("�") && line.isWellFormed())).toBe(true);
  });

  it("writes CRLF lines with the calendar header and a timed event in its own zone", () => {
    const ics = IcsCalendar.write({ name: "Akan; Office", events: [eventOf()], now: at("2026-11-10T00:00:00Z") });
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "").includes("\n")).toBe(false);
    const lines = linesOf(ics);
    expect(lines.slice(0, -1)).not.toContain("");
    expect(lines).toContain("X-WR-CALNAME:Akan\\; Office");
    expect(lines).toContain("DTSTART;TZID=Asia/Seoul:20261201T100000");
    expect(lines).toContain("DTEND;TZID=Asia/Seoul:20261201T110000");
    expect(lines).toContain("DTSTAMP:20261110T000000Z");
    expect(lines).toContain("UID:series-1@shop.example");
    expect(lines).toContain("SEQUENCE:0");
    expect(lines).toContain("STATUS:CONFIRMED");
    expect(lines).toContain("TZID:Asia/Seoul");
    expect(lines).toContain("TZOFFSETTO:+0900");
  });

  it("writes an all-day event as dates in its zone, the end excluded", () => {
    const lines = IcsCalendar.eventLines(
      eventOf({ allDay: true, startAt: at("2026-11-30T15:00:00Z"), endAt: at("2026-12-02T15:00:00Z") }),
    );
    expect(lines).toContain("DTSTART;VALUE=DATE:20261201");
    expect(lines).toContain("DTEND;VALUE=DATE:20261203");
  });

  it("writes the rule and its excluded starts in the series' own form", () => {
    const timed = IcsCalendar.eventLines(
      eventOf({
        rrule: "FREQ=WEEKLY;BYDAY=TU;UNTIL=20261231",
        exDates: [at("2026-12-08T01:00:00Z"), at("2026-12-15T01:00:00Z"), at("2026-12-08T01:00:00Z")],
      }),
    );
    expect(timed).toContain("RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20261231T145959Z");
    expect(timed).toContain("EXDATE;TZID=Asia/Seoul:20261208T100000,20261215T100000");
    const allDay = IcsCalendar.eventLines(
      eventOf({
        allDay: true,
        startAt: at("2026-11-30T15:00:00Z"),
        endAt: at("2026-12-01T15:00:00Z"),
        rrule: "FREQ=DAILY;UNTIL=20261204T145959Z",
        exDates: [at("2026-12-02T15:00:00Z")],
      }),
    );
    expect(allDay).toContain("RRULE:FREQ=DAILY;UNTIL=20261204");
    expect(allDay).toContain("EXDATE;VALUE=DATE:20261203");
  });

  it("writes an exception under the series' UID with the original start as RECURRENCE-ID and no rule", () => {
    const lines = IcsCalendar.eventLines(
      eventOf({
        sequence: 2,
        rrule: "FREQ=WEEKLY",
        startAt: at("2026-12-08T03:00:00Z"),
        endAt: at("2026-12-08T04:00:00Z"),
        recurrenceId: { originalStartAt: at("2026-12-08T01:00:00Z"), allDay: false, timeZone: "Asia/Seoul" },
      }),
    );
    expect(lines).toContain("UID:series-1@shop.example");
    expect(lines).toContain("RECURRENCE-ID;TZID=Asia/Seoul:20261208T100000");
    expect(lines).toContain("DTSTART;TZID=Asia/Seoul:20261208T120000");
    expect(lines.some((line) => line.startsWith("RRULE"))).toBe(false);
  });

  it("describes a daylight-saving zone with each transition at its local wall time", () => {
    const lines = IcsCalendar.timeZoneLines("America/New_York", 2026, 2026);
    const text = lines.join("\n");
    expect(text).toContain("BEGIN:DAYLIGHT\nDTSTART:20260308T020000\nTZOFFSETFROM:-0500\nTZOFFSETTO:-0400");
    expect(text).toContain("BEGIN:STANDARD\nDTSTART:20261101T020000\nTZOFFSETFROM:-0400\nTZOFFSETTO:-0500");
    expect(IcsCalendar.timeZoneLines("Asia/Seoul", 2026, 2027).filter((line) => line.startsWith("BEGIN:"))).toEqual([
      "BEGIN:VTIMEZONE",
      "BEGIN:STANDARD",
    ]);
  });

  it("writes a zone that is not a known zone name as UTC, so it can never add lines to the feed", () => {
    const injected = "Asia/Seoul\r\nBEGIN:VEVENT\r\nSUMMARY:Injected";
    const ics = IcsCalendar.write({
      name: "Team",
      events: [eventOf({ timeZone: injected }), eventOf({ uid: "two", timeZone: "Not/AZone" })],
      now: at("2026-11-10T00:00:00Z"),
    });
    const lines = linesOf(ics);
    expect(lines.filter((line) => line === "BEGIN:VEVENT")).toHaveLength(2);
    expect(lines.some((line) => line.includes("Injected") || line.includes("Not/AZone"))).toBe(false);
    expect(lines.filter((line) => line === "DTSTART;TZID=UTC:20261201T010000")).toHaveLength(2);
    expect(lines.filter((line) => line === "TZID:UTC")).toHaveLength(1);
    expect(IcsCalendar.zoneOf("America/New_York")).toBe("America/New_York");
  });

  it("answers the same zone block again from its cache, a copy the caller may change", () => {
    const first = IcsCalendar.timeZoneLines("Europe/Paris", 2020, 2030);
    const kept = [...first];
    first.push("END:VCALENDAR");
    expect(IcsCalendar.timeZoneLines("Europe/Paris", 2020, 2030)).toEqual(kept);
  });

  it("marks a private event and a free one", () => {
    const lines = IcsCalendar.eventLines(eventOf({ isPrivate: true, isTransparent: true, status: "tentative" }));
    expect(lines).toEqual(expect.arrayContaining(["CLASS:PRIVATE", "TRANSP:TRANSPARENT", "STATUS:TENTATIVE"]));
  });
});
