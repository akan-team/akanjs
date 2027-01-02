import { afterEach, describe, expect, test } from "bun:test";
import { type Dayjs, dayjs } from "akanjs/base";
import utc from "dayjs/plugin/utc.js";
import { clockOf, readBy } from "./namedClock";

const own = process.env.TZ;
afterEach(() => {
  process.env.TZ = own;
});

const hereAndInBerlin = (at: string, read: (date: Dayjs) => unknown) => {
  process.env.TZ = "Europe/Berlin";
  const there = read(dayjs(at));
  process.env.TZ = "Asia/Seoul";
  return [read(readBy(clockOf("Europe/Berlin"), dayjs(at))), there];
};

describe("the date `disabledDate` is asked about, for a place in Berlin and a visitor in Seoul", () => {
  const format = "YYYY-MM-DD HH:mm Z";
  test.each([
    ["clone()", (date: Dayjs) => date.clone().format(format)],
    ["dayjs(date)", (date: Dayjs) => dayjs(date).format(format)],
    ["add(1, day)", (date: Dayjs) => date.add(1, "day").format(format)],
    ["add(1, day).day()", (date: Dayjs) => date.add(1, "day").day()],
    ["startOf(day).add(1, day)", (date: Dayjs) => date.startOf("day").add(1, "day").format(format)],
    ["hour(9)", (date: Dayjs) => date.hour(9).format(format)],
    ["diff(the day now, day)", (date: Dayjs) => date.diff(dayjs("2027-03-26T09:00:00Z"), "day")],
    ["days left in the month", (date: Dayjs) => date.endOf("month").diff(date, "day")],
    ["add(1, month).startOf(week)", (date: Dayjs) => date.add(1, "month").startOf("week").format(format)],
    ["startOf(year).endOf(month)", (date: Dayjs) => date.startOf("year").endOf("month").format(format)],
    ["toDate().getDay()", (date: Dayjs) => date.toDate().getDay()],
    ["isBefore(a moment, day)", (date: Dayjs) => date.isBefore(dayjs("2027-03-23T23:00:00Z"), "day")],
    ["a moment.isSame(date, day)", (date: Dayjs) => dayjs("2027-03-23T12:00:00Z").isSame(date, "day")],
    ["a moment.diff(date, day)", (date: Dayjs) => dayjs("2027-03-26T09:00:00Z").diff(date, "day")],
  ] as const)("%s is that of the place", (_name, read) => {
    for (const at of ["2027-03-22T23:00:00Z", "2027-03-23T19:00:00Z", "2027-03-23T12:00:00Z"]) {
      const [asked, there] = hereAndInBerlin(at, read);
      expect(asked).toEqual(there);
    }
  });
});

test("a date of no place stays the visitor's, one with an offset of its own too", () => {
  process.env.TZ = "Asia/Seoul";
  dayjs.extend(utc);
  readBy(clockOf("Europe/Berlin"), dayjs());
  const at = dayjs("2027-03-22T23:30:00Z");
  expect(at.startOf("day").toISOString()).toBe("2027-03-22T15:00:00.000Z");
  expect(at.toDate().getDate()).toBe(23);
  const inLisbon = at.utcOffset(60);
  expect(inLisbon.startOf("day").format()).toBe("2027-03-23T00:00:00+01:00");
  const inBerlin = readBy(clockOf("Europe/Berlin"), dayjs("2027-03-23T22:30:00Z"));
  expect([at.utc().isSame(inBerlin, "day"), at.isSame(inBerlin, "day")]).toEqual([false, true]);
});
