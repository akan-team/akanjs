import { describe, expect, it } from "bun:test";

import { calendarLanes, calendarLayout, clipToDay } from "./calendarLayout";

const at = (hhmm: string) => new Date(`2026-11-10T${hhmm}:00Z`);
const event = (id: string, start: string, end: string) => ({ id, startAt: at(start), endAt: at(end) });
const columnsOf = (slots: ReturnType<typeof calendarLayout>) =>
  Object.fromEntries(slots.map(({ id, column, columnCount }) => [id, [column, columnCount]]));

describe("calendarLayout", () => {
  it("gives every separate cluster one full-width column, touching events included", () => {
    const slots = calendarLayout([
      event("a", "09:00", "10:00"),
      event("b", "10:00", "11:00"),
      event("c", "13:00", "14:00"),
    ]);
    expect(columnsOf(slots)).toEqual({ a: [0, 1], b: [0, 1], c: [0, 1] });
  });

  it("splits a triple overlap into three columns, longer first on a tie", () => {
    const slots = calendarLayout([
      event("short", "09:00", "09:30"),
      event("long", "09:00", "12:00"),
      event("mid", "09:15", "10:00"),
    ]);
    expect(columnsOf(slots)).toEqual({ long: [0, 3], short: [1, 3], mid: [2, 3] });
  });

  it("reuses a freed column inside a chained cluster and sizes the whole chain alike", () => {
    const slots = calendarLayout([
      event("a", "09:00", "10:00"),
      event("b", "09:30", "11:00"),
      event("c", "10:30", "12:00"),
      event("d", "11:30", "12:30"),
      event("e", "15:00", "16:00"),
    ]);
    expect(columnsOf(slots)).toEqual({ a: [0, 2], b: [1, 2], c: [0, 2], d: [1, 2], e: [0, 1] });
  });

  it("returns slots in input order", () => {
    const slots = calendarLayout([event("late", "15:00", "16:00"), event("early", "08:00", "09:00")]);
    expect(slots.map(({ id }) => id)).toEqual(["late", "early"]);
  });

  it("stretches short events to a minimum height before checking overlap", () => {
    const events = [event("a", "09:00", "09:05"), event("b", "09:10", "09:40")];
    expect(columnsOf(calendarLayout(events))).toEqual({ a: [0, 1], b: [0, 1] });
    expect(columnsOf(calendarLayout(events, 15 * 60_000))).toEqual({ a: [0, 2], b: [1, 2] });
  });
});

describe("clipToDay", () => {
  const [dayStart, dayEnd] = [at("00:00"), new Date("2026-11-11T00:00:00Z")];

  it("clips an event that crosses midnight to the day", () => {
    const clipped = clipToDay(
      { id: "x", startAt: new Date("2026-11-09T22:00:00Z"), endAt: at("02:00") },
      dayStart,
      dayEnd,
    );
    expect(clipped).toEqual({ id: "x", startAt: dayStart, endAt: at("02:00") });
  });

  it("drops an event outside the day, and one that only touches its end", () => {
    expect(clipToDay(event("x", "00:00", "00:00"), dayEnd, new Date("2026-11-12T00:00:00Z"))).toBeNull();
    expect(
      clipToDay({ id: "x", startAt: at("22:00"), endAt: dayEnd }, dayEnd, new Date("2026-11-12T00:00:00Z")),
    ).toBeNull();
  });

  it("keeps a zero-length event that starts inside the day", () => {
    expect(clipToDay(event("x", "09:00", "09:00"), dayStart, dayEnd)).toEqual(event("x", "09:00", "09:00"));
  });
});

describe("calendarLanes", () => {
  const monday = new Date("2026-11-08T15:00:00Z");
  const span = (id: string, from: string, to: string, allDay = false) => ({
    id,
    startAt: new Date(from),
    endAt: new Date(to),
    allDay,
  });
  const lanesOf = (segments: ReturnType<typeof calendarLanes>) =>
    Object.fromEntries(segments.map(({ id, start, span: days, lane }) => [id, [start, days, lane]]));

  it("lays a multi-day event across its days and stacks what it covers under it", () => {
    const segments = calendarLanes(
      [
        span("lunch", "2026-11-10T03:00:00Z", "2026-11-10T04:00:00Z"),
        span("trip", "2026-11-09T15:00:00Z", "2026-11-12T15:00:00Z", true),
        span("standup", "2026-11-08T23:00:00Z", "2026-11-08T23:15:00Z"),
      ],
      monday,
      7,
    );
    expect(lanesOf(segments)).toEqual({ standup: [0, 1, 0], trip: [1, 3, 0], lunch: [1, 1, 1] });
  });

  it("clips to the shown days, keeps a zero-length mark on its day and reuses a lane once it frees", () => {
    const segments = calendarLanes(
      [
        span("before", "2026-11-05T15:00:00Z", "2026-11-10T15:00:00Z", true),
        span("due", "2026-11-12T00:00:00Z", "2026-11-12T00:00:00Z"),
        span("after", "2026-11-14T15:00:00Z", "2026-11-20T15:00:00Z", true),
      ],
      monday,
      7,
    );
    expect(lanesOf(segments)).toEqual({ before: [0, 2, 0], due: [3, 1, 0], after: [6, 1, 0] });
  });
});
