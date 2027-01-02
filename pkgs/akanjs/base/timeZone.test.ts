import { afterEach, describe, expect, test } from "bun:test";
import { AkanError } from "./akanError";
import { dayjs } from "./primitiveRegistry";
import { TimeZone } from "./timeZone";

const spanOf = (zone: string, unit: "day" | "week" | "month" | "year", at: string | Date) => {
  const { from, to } = TimeZone.of(zone).range(unit, at);
  return [from.toISOString(), to.toISOString(), to.diff(from, "hour", true)];
};
const codeOf = (attempt: () => unknown) => {
  try {
    attempt();
  } catch (error) {
    return AkanError.is(error) ? error.code : String(error);
  }
  return null;
};

describe("a day in a time zone", () => {
  test("is cut at its own midnight, on the days its clocks move too", () => {
    expect(spanOf("America/New_York", "day", "2026-03-08")).toEqual([
      "2026-03-08T05:00:00.000Z",
      "2026-03-09T04:00:00.000Z",
      23,
    ]);
    expect(spanOf("America/New_York", "day", "2026-11-01")).toEqual([
      "2026-11-01T04:00:00.000Z",
      "2026-11-02T05:00:00.000Z",
      25,
    ]);
    expect(spanOf("Europe/Paris", "day", "2026-03-29")[2]).toBe(23);
    expect(spanOf("Europe/Paris", "day", "2026-10-25")[2]).toBe(25);
    expect(spanOf("Australia/Lord_Howe", "day", "2026-04-05")[2]).toBe(24.5);
    expect(spanOf("Australia/Lord_Howe", "day", "2026-10-04")[2]).toBe(23.5);
    expect(spanOf("Asia/Seoul", "day", "2026-05-10")[2]).toBe(24);
    expect(spanOf("Asia/Seoul", "day", "1987-05-10")[2]).toBe(23);
    expect(spanOf("Asia/Seoul", "day", "1988-10-09")[2]).toBe(25);
  });

  test("starts at its first moment where it has no midnight, and at the first of two", () => {
    expect(spanOf("America/Sao_Paulo", "day", "2017-10-15")).toEqual([
      "2017-10-15T03:00:00.000Z",
      "2017-10-16T02:00:00.000Z",
      23,
    ]);
    expect(spanOf("America/Havana", "day", "2026-11-01")[0]).toBe("2026-11-01T04:00:00.000Z");
  });

  test("holds no moment where the place skipped it", () => {
    const zone = TimeZone.of("Pacific/Apia");
    const { from, to } = zone.range("day", "2011-12-30");
    expect(to.valueOf()).toBe(from.valueOf());
    expect(zone.dayOf(from.subtract(1, "ms"))).toBe("2011-12-29");
    expect(zone.dayOf(from)).toBe("2011-12-31");
  });

  test("meets the next one without a gap and agrees with Intl, for ten years", () => {
    for (const name of ["America/New_York", "Europe/Paris", "Australia/Lord_Howe", "Pacific/Apia", "Asia/Seoul"]) {
      const zone = TimeZone.of(name);
      const clock = new Intl.DateTimeFormat("sv-SE", { timeZone: name, dateStyle: "short", timeStyle: "medium" });
      let next = zone.range("day", "2008-01-01").from;
      for (let day = Date.UTC(2008, 0, 1); day < Date.UTC(2018, 0, 1); day += 86_400_000) {
        const written = new Date(day).toISOString().slice(0, 10);
        const { from, to } = zone.range("day", written);
        expect(from.valueOf()).toBe(next.valueOf());
        next = to;
        if (from.isSame(to)) continue;
        expect(clock.format(from.valueOf())).toStartWith(written);
        expect(clock.format(from.valueOf() - 1) < written).toBe(true);
        expect(clock.format(to.valueOf() - 1)).toStartWith(written);
        expect(zone.dayOf(from)).toBe(written);
        expect(zone.dayOf(to.subtract(1, "ms"))).toBe(written);
      }
    }
  });

  test("is told before 1970, to the second a place's own time was kept in", () => {
    expect(TimeZone.of("Asia/Seoul").dayOf(new Date(-1))).toBe("1970-01-01");
    expect(TimeZone.of("America/New_York").dayOf(new Date("1969-07-21T02:56:15Z"))).toBe("1969-07-20");
    expect(spanOf("Africa/Monrovia", "day", "1970-01-01")[0]).toBe("1970-01-01T00:44:30.000Z");
  });
});

describe("a week, a month and a year in a time zone", () => {
  test("run from the first midnight to the first after them", () => {
    expect(spanOf("America/New_York", "month", "2026-03")).toEqual([
      "2026-03-01T05:00:00.000Z",
      "2026-04-01T04:00:00.000Z",
      743,
    ]);
    expect(spanOf("Europe/Paris", "year", "2026")).toEqual([
      "2025-12-31T23:00:00.000Z",
      "2026-12-31T23:00:00.000Z",
      8760,
    ]);
    expect(spanOf("Asia/Seoul", "month", "2026-12").slice(0, 2)).toEqual([
      "2026-11-30T15:00:00.000Z",
      "2026-12-31T15:00:00.000Z",
    ]);
  });

  test("hold the moment asked about, by the calendar there", () => {
    const at = new Date("2026-03-01T03:00:00Z");
    expect(spanOf("Asia/Seoul", "month", at)[0]).toBe("2026-02-28T15:00:00.000Z");
    expect(spanOf("America/New_York", "month", at)[0]).toBe("2026-02-01T05:00:00.000Z");
    expect(TimeZone.of("Asia/Seoul").range("month", dayjs(at)).from.toISOString()).toBe("2026-02-28T15:00:00.000Z");
  });

  test("start on a Monday", () => {
    for (const day of ["2026-03-02", "2026-03-05", "2026-03-08"])
      expect(spanOf("America/New_York", "week", day)).toEqual([
        "2026-03-02T05:00:00.000Z",
        "2026-03-09T04:00:00.000Z",
        167,
      ]);
  });
});

describe("a time of a day in a time zone", () => {
  const own = process.env.TZ;
  afterEach(() => {
    process.env.TZ = own;
  });

  test.each([
    ["Asia/Seoul", "2027-03-28", "09:00", "2027-03-28T00:00:00.000Z"],
    ["Europe/Berlin", "2027-03-27", "09:00", "2027-03-27T08:00:00.000Z"],
    ["Europe/Berlin", "2027-03-28", "09:00", "2027-03-28T07:00:00.000Z"],
    ["Europe/Berlin", "2027-10-31", "09:00:30", "2027-10-31T08:00:30.000Z"],
    ["America/New_York", "2027-03-14", "00:00", "2027-03-14T05:00:00.000Z"],
    ["America/New_York", "2027-11-07", "23:59", "2027-11-08T04:59:00.000Z"],
    ["Australia/Lord_Howe", "2027-04-04", "09:00", "2027-04-03T22:30:00.000Z"],
    ["Australia/Lord_Howe", "2027-10-03", "09:00", "2027-10-02T22:00:00.000Z"],
  ])("is the moment the clocks of %s show it: %s %s", (name, day, time, moment) => {
    for (const server of ["Etc/UTC", "Asia/Seoul", "America/New_York"]) {
      process.env.TZ = server;
      const zone = TimeZone.of(name);
      expect(zone.at(day, time).toISOString()).toBe(moment);
      expect(zone.at(zone.range("day", day).from, time).toISOString()).toBe(moment);
      expect(zone.at(zone.at(day, "23:59").toDate(), time).toISOString()).toBe(moment);
    }
  });

  test.each([
    ["Europe/Berlin", "2027-03-28", "02:30", "2027-03-28T01:30:00.000Z"],
    ["America/New_York", "2027-03-14", "02:30", "2027-03-14T07:30:00.000Z"],
    ["Australia/Lord_Howe", "2027-10-03", "02:15", "2027-10-02T15:45:00.000Z"],
    ["Pacific/Apia", "2011-12-30", "09:00", "2011-12-30T19:00:00.000Z"],
  ])("is as much later as the clocks of %s skip, where they skip it: %s %s", (name, day, time, moment) => {
    expect(TimeZone.of(name).at(day, time).toISOString()).toBe(moment);
  });

  test.each([
    ["Europe/Berlin", "2027-10-31", "02:30", "2027-10-31T00:30:00.000Z"],
    ["America/New_York", "2027-11-07", "01:30", "2027-11-07T05:30:00.000Z"],
    ["Australia/Lord_Howe", "2027-04-04", "01:45", "2027-04-03T14:45:00.000Z"],
  ])("is the first of the two where the clocks of %s show it twice: %s %s", (name, day, time, moment) => {
    expect(TimeZone.of(name).at(day, time).toISOString()).toBe(moment);
  });

  test("is what `Date` takes it for on a machine in that zone, each quarter of an hour of the days around a change", () => {
    const changes = ["2027-03-14", "2027-03-28", "2027-04-04", "2027-10-03", "2027-10-31", "2027-11-07"];
    for (const name of ["Asia/Seoul", "Europe/Berlin", "America/New_York", "Australia/Lord_Howe"]) {
      process.env.TZ = name;
      const zone = TimeZone.of(name);
      for (const change of changes)
        for (let quarter = -96; quarter < 192; quarter += 1) {
          const wall = new Date(Date.parse(change) + quarter * 900_000).toISOString();
          const moment = zone.at(wall.slice(0, 10), wall.slice(11, 16));
          expect(moment.toISOString()).toBe(new Date(wall.slice(0, 16)).toISOString());
        }
    }
  });

  test("is refused where it is none, and so is a day", () => {
    const zone = TimeZone.of("Asia/Seoul");
    for (const time of ["9:00", "24:00", "09:60", "0900", "09:00Z", ""])
      expect(codeOf(() => zone.at("2027-03-28", time))).toBe("invalidTime");
    for (const day of ["2027-03", "2027-02-29", dayjs("never")])
      expect(codeOf(() => zone.at(day, "09:00"))).toBe("invalidDate");
  });
});

describe("a time zone", () => {
  const own = process.env.TZ;
  afterEach(() => {
    process.env.TZ = own;
  });

  test("answers the same whichever zone the server runs in", () => {
    const answers = ["UTC", "Asia/Seoul", "America/New_York"].map((server) => {
      process.env.TZ = server;
      const at = new Date("2026-03-08T04:59:59Z");
      return {
        machine: at.getTimezoneOffset(),
        day: TimeZone.of("America/New_York").dayOf(at),
        spans: ["2026-03-08", "2026-11-01"].map((day) => spanOf("America/New_York", "day", day)),
        month: spanOf("Europe/Paris", "month", "2026-10"),
      };
    });
    expect(answers.map(({ machine }) => machine)).toEqual([0, -540, 300]);
    const [first, ...others] = answers.map(({ day, spans, month }) => ({ day, spans, month }));
    expect(first?.day).toBe("2026-03-07");
    for (const other of others) expect(other).toEqual(first);
  });

  test("is refused by a name nobody knows, a missing one among them", () => {
    for (const name of ["Asia/Seul", "", undefined, null])
      expect(codeOf(() => TimeZone.of(name as string))).toBe("unknownTimeZone");
    expect(TimeZone.of("asia/seoul")).toBe(TimeZone.of("Asia/Seoul"));
  });

  test("refuses a date that is none, or too short to name what is asked for", () => {
    const zone = TimeZone.of("Asia/Seoul");
    for (const text of ["2026-02-30", "2026-13", "2026-3-8", "2026-03-08T00:00:00Z", ""])
      expect(codeOf(() => zone.range("day", text))).toBe("invalidDate");
    expect(codeOf(() => zone.range("day", "2026-03"))).toBe("invalidDate");
    expect(codeOf(() => zone.range("month", "2026"))).toBe("invalidDate");
    expect(codeOf(() => zone.dayOf(new Date(Number.NaN)))).toBe("invalidDate");
    expect(codeOf(() => zone.range("month", dayjs("never")))).toBe("invalidDate");
  });
});
