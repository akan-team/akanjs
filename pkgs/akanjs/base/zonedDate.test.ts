import { afterEach, describe, expect, test } from "bun:test";
import { deepObjectify } from "../common/objectify";
import { zonedDateOf } from "./zonedDate";

const own = process.env.TZ;
afterEach(() => {
  process.env.TZ = own;
});

const zones = [
  "Asia/Seoul",
  "America/New_York",
  "Europe/London",
  "Australia/Lord_Howe",
  "America/Sao_Paulo",
  "Pacific/Apia",
  "Asia/Kathmandu",
  "Etc/UTC",
];
const wall = (date: Date) => [
  [date.getFullYear(), date.getMonth(), date.getDate(), date.getDay()],
  [date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds()],
  [date.getTimezoneOffset(), date.getTime()],
  [date.toLocaleString("en-US"), date.toLocaleDateString("ko"), date.toLocaleTimeString("en-US", { hour: "numeric" })],
];
/** What a `Date` says around every turn of a zone's clocks in the years given, and once a week between them. */
const said = (Ctor: ReturnType<typeof zonedDateOf>, years: [number, number]) => {
  const lines: unknown[] = [];
  for (let at = Date.UTC(years[0], 0, 1); at < Date.UTC(years[1], 0, 1); at += 7 * 86_400_000 + 1_234_567) {
    const date = new Ctor(at);
    const [year, month, day, hour, minute] = [
      date.getFullYear(),
      date.getMonth(),
      date.getDate(),
      date.getHours(),
      date.getMinutes(),
    ];
    lines.push(wall(date), new Ctor(year, month, day, hour, minute).getTime(), new Ctor(year, month).getTime());
    lines.push(new Ctor(at).setHours(0, 0, 0, 0), new Ctor(at).setMonth(month + 7, 31), new Ctor(at).setDate(45));
    lines.push(new Ctor(at).setFullYear(2024, 1, 29), new Ctor(at).setMinutes(-90), new Ctor(at).setSeconds(4000));
    for (const text of [`${year}-03-08T02:30:00`, `${year}/11/1 01:30`, `${year}-07-01`, `${year}-07-01T00:00Z`])
      lines.push(new Ctor(text).getTime());
    for (const text of [`12-26-${year}`, `26-Dec-${year}`, `12-26-${year} 10:00-0330`])
      lines.push(new Ctor(text).getTime());
  }
  return lines;
};

describe("zonedDateOf", () => {
  test.each(zones)("is in any browser the Date of a machine in %s", (timeZone) => {
    process.env.TZ = timeZone;
    const onServer = said(Date, [2009, 2014]);
    for (const visitor of ["America/New_York", "Asia/Seoul", "Etc/UTC"]) {
      process.env.TZ = visitor;
      expect(said(zonedDateOf(timeZone), [2009, 2014])).toEqual(onServer);
    }
  });

  test("reads an hour the clocks skip by the offset before, and one they repeat as the first", () => {
    process.env.TZ = "Asia/Seoul";
    const NewYork = zonedDateOf("America/New_York");
    expect(new NewYork(2026, 2, 8, 2, 30).toISOString()).toBe("2026-03-08T07:30:00.000Z");
    expect(new NewYork(2026, 10, 1, 1, 30).toISOString()).toBe("2026-11-01T05:30:00.000Z");
    expect(new Date(new NewYork(2026, 2, 8).setHours(24)).toISOString()).toBe("2026-03-09T04:00:00.000Z");
  });

  test("is a Date to whoever takes it, and holds what is no date at all", () => {
    const Seoul = zonedDateOf("Asia/Seoul");
    const at = new Seoul("2026-12-26T00:30:00+09:00");
    expect(at).toBeInstanceOf(Date);
    expect([new Date(at).getTime(), +at, structuredClone(at).getTime()]).toEqual(Array(3).fill(at.getTime()));
    expect(JSON.stringify({ at })).toBe('{"at":"2026-12-25T15:30:00.000Z"}');
    expect([Seoul.UTC(2026, 0), Seoul.parse("2026-01-01")]).toEqual([Date.UTC(2026, 0), Date.parse("2026-01-01")]);
    const never = new Seoul("never");
    expect([never.getHours(), never.getTime(), never.setHours(3), never.getTimezoneOffset()]).toEqual(
      Array(4).fill(Number.NaN),
    );
    expect([new Seoul(0).getHours(), new Seoul(at).getHours()]).toEqual([9, 0]);
    expect(Math.abs(new Seoul().getTime() - Date.now())).toBeLessThan(1000);
  });

  test("stays a date in the copy a form is opened with and sent by", () => {
    const at = new (zonedDateOf("Asia/Seoul"))("2026-12-25T15:30:00.000Z");
    expect(deepObjectify({ at }).at).toBe(at);
    expect(deepObjectify<unknown>({ at }, { convertDate: "string" })).toEqual({ at: "2026-12-25T15:30:00.000Z" });
  });

  test("is the browser's own Date where it does not know the zone", () => {
    expect(zonedDateOf("Mars/Olympus")).toBe(Date);
    expect(zonedDateOf("")).toBe(Date);
  });
});
