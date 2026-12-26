import { describe, expect, it } from "bun:test";
import { cpuClock } from "./cpuClock.spec";

import { describeRRule, expandRecurrence, formatRRule, parseRRule, type RRule } from "./recurrence";

const ruleOf = (text: string) => {
  const rule = parseRRule(text);
  if (!rule) throw new Error(`unsupported rule in test: ${text}`);
  return rule;
};
const iso = (dates: Date[]) => dates.map((date) => date.toISOString());
const window = (from: string, to: string) => ({ from: new Date(from), to: new Date(to) });

describe("parseRRule", () => {
  it("reads the supported parts, with or without the RRULE: prefix", () => {
    expect(parseRRule("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH")).toEqual({
      freq: "WEEKLY",
      interval: 2,
      byDay: [
        { weekday: "TU", nth: null },
        { weekday: "TH", nth: null },
      ],
      byMonthDay: [],
      byMonth: [],
      weekStart: "MO",
      count: null,
      until: null,
    });
    expect(ruleOf("freq=monthly;byday=-1fr").byDay).toEqual([{ weekday: "FR", nth: -1 }]);
    expect(ruleOf("FREQ=DAILY;UNTIL=20261231").until).toEqual({ at: new Date("2026-12-31T00:00:00Z"), isDate: true });
    expect(ruleOf("FREQ=DAILY;UNTIL=20261231T145959Z").until).toEqual({
      at: new Date("2026-12-31T14:59:59Z"),
      isDate: false,
    });
  });

  it("refuses what it cannot expand faithfully", () => {
    for (const text of [
      "",
      "INTERVAL=2",
      "FREQ=HOURLY",
      "FREQ=WEEKLY;BYHOUR=9",
      "FREQ=WEEKLY;BYSETPOS=1",
      "FREQ=WEEKLY;BYDAY=2TU",
      "FREQ=WEEKLY;BYMONTHDAY=1",
      "FREQ=MONTHLY;BYDAY=6TU",
      "FREQ=MONTHLY;BYMONTH=3",
      "FREQ=MONTHLY;BYMONTHDAY=0",
      "FREQ=MONTHLY;BYMONTHDAY=32",
      "FREQ=DAILY;INTERVAL=0",
      "FREQ=DAILY;COUNT=3;UNTIL=20261231",
      "FREQ=DAILY;UNTIL=20261231T090000",
      "FREQ=DAILY;UNTIL=20260231",
      "FREQ=DAILY;FREQ=WEEKLY",
      "FREQ=DAILY;BYDAY=XX",
    ]) {
      expect(parseRRule(text)).toBeNull();
    }
  });

  it("round-trips through formatRRule", () => {
    for (const text of [
      "FREQ=DAILY",
      "FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH",
      "FREQ=WEEKLY;BYDAY=MO;WKST=SU",
      "FREQ=MONTHLY;BYDAY=2TU",
      "FREQ=MONTHLY;BYMONTHDAY=31;COUNT=5",
      "FREQ=MONTHLY;BYMONTHDAY=-1",
      "FREQ=YEARLY;BYMONTH=11;BYDAY=4TH",
      "FREQ=DAILY;UNTIL=20261231",
      "FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20261231T145959Z",
    ]) {
      expect(formatRRule(ruleOf(text))).toBe(text);
      expect(parseRRule(formatRRule(ruleOf(text)))).toEqual(ruleOf(text));
    }
    expect(formatRRule(ruleOf("RRULE:FREQ=MONTHLY;INTERVAL=1;BYDAY=+2TU;WKST=MO"))).toBe("FREQ=MONTHLY;BYDAY=2TU");
  });
});

describe("expandRecurrence", () => {
  it("keeps the Seoul wall time and includes DTSTART as the first occurrence", () => {
    const dates = expandRecurrence(
      ruleOf("FREQ=DAILY"),
      new Date("2026-11-10T00:00:00Z"),
      "Asia/Seoul",
      window("2026-11-01T00:00:00Z", "2026-11-13T00:00:00Z"),
    );
    expect(iso(dates)).toEqual(["2026-11-10T00:00:00.000Z", "2026-11-11T00:00:00.000Z", "2026-11-12T00:00:00.000Z"]);
  });

  it("expands on the Seoul calendar day, not the UTC one", () => {
    const dates = expandRecurrence(
      ruleOf("FREQ=WEEKLY;BYDAY=TU"),
      new Date("2026-11-09T16:30:00Z"),
      "Asia/Seoul",
      window("2026-11-01T00:00:00Z", "2026-11-25T00:00:00Z"),
    );
    expect(iso(dates)).toEqual(["2026-11-09T16:30:00.000Z", "2026-11-16T16:30:00.000Z", "2026-11-23T16:30:00.000Z"]);
  });

  it("holds 09:00 New York across the March spring-forward", () => {
    const dates = expandRecurrence(
      ruleOf("FREQ=DAILY"),
      new Date("2026-03-06T14:00:00Z"),
      "America/New_York",
      window("2026-03-01T00:00:00Z", "2026-03-10T00:00:00Z"),
    );
    expect(iso(dates)).toEqual([
      "2026-03-06T14:00:00.000Z",
      "2026-03-07T14:00:00.000Z",
      "2026-03-08T13:00:00.000Z",
      "2026-03-09T13:00:00.000Z",
    ]);
  });

  it("holds 09:00 New York across the November fall-back", () => {
    const dates = expandRecurrence(
      ruleOf("FREQ=DAILY"),
      new Date("2026-10-30T13:00:00Z"),
      "America/New_York",
      window("2026-10-30T00:00:00Z", "2026-11-03T00:00:00Z"),
    );
    expect(iso(dates)).toEqual([
      "2026-10-30T13:00:00.000Z",
      "2026-10-31T13:00:00.000Z",
      "2026-11-01T14:00:00.000Z",
      "2026-11-02T14:00:00.000Z",
    ]);
  });

  it("moves a wall time the spring-forward skips past the gap, and takes the first of a repeated one", () => {
    const skipped = expandRecurrence(
      ruleOf("FREQ=DAILY;COUNT=3"),
      new Date("2026-03-07T07:30:00Z"),
      "America/New_York",
      window("2026-03-01T00:00:00Z", "2026-03-31T00:00:00Z"),
    );
    expect(iso(skipped)).toEqual(["2026-03-07T07:30:00.000Z", "2026-03-08T07:30:00.000Z", "2026-03-09T06:30:00.000Z"]);
    const repeated = expandRecurrence(
      ruleOf("FREQ=DAILY;COUNT=3"),
      new Date("2026-10-31T05:30:00Z"),
      "America/New_York",
      window("2026-10-01T00:00:00Z", "2026-11-30T00:00:00Z"),
    );
    expect(iso(repeated)).toEqual(["2026-10-31T05:30:00.000Z", "2026-11-01T05:30:00.000Z", "2026-11-02T06:30:00.000Z"]);
  });

  it("expands every other week on Tuesday and Thursday", () => {
    const dates = expandRecurrence(
      ruleOf("FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH"),
      new Date("2026-11-03T01:00:00Z"),
      "Asia/Seoul",
      window("2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z"),
    );
    expect(iso(dates)).toEqual([
      "2026-11-03T01:00:00.000Z",
      "2026-11-05T01:00:00.000Z",
      "2026-11-17T01:00:00.000Z",
      "2026-11-19T01:00:00.000Z",
    ]);
  });

  it("expands the second Tuesday and the last Friday of each month", () => {
    const second = expandRecurrence(
      ruleOf("FREQ=MONTHLY;BYDAY=2TU"),
      new Date("2026-11-10T01:00:00Z"),
      "Asia/Seoul",
      window("2026-11-01T00:00:00Z", "2027-03-01T00:00:00Z"),
    );
    expect(iso(second)).toEqual([
      "2026-11-10T01:00:00.000Z",
      "2026-12-08T01:00:00.000Z",
      "2027-01-12T01:00:00.000Z",
      "2027-02-09T01:00:00.000Z",
    ]);
    const last = expandRecurrence(
      ruleOf("FREQ=MONTHLY;BYDAY=-1FR"),
      new Date("2026-11-27T09:00:00Z"),
      "Asia/Seoul",
      window("2026-11-01T00:00:00Z", "2027-03-01T00:00:00Z"),
    );
    expect(iso(last)).toEqual([
      "2026-11-27T09:00:00.000Z",
      "2026-12-25T09:00:00.000Z",
      "2027-01-29T09:00:00.000Z",
      "2027-02-26T09:00:00.000Z",
    ]);
  });

  it("skips months without a 31st", () => {
    const dates = expandRecurrence(
      ruleOf("FREQ=MONTHLY;BYMONTHDAY=31"),
      new Date("2026-10-31T01:00:00Z"),
      "Asia/Seoul",
      window("2026-10-01T00:00:00Z", "2027-06-01T00:00:00Z"),
    );
    expect(iso(dates)).toEqual([
      "2026-10-31T01:00:00.000Z",
      "2026-12-31T01:00:00.000Z",
      "2027-01-31T01:00:00.000Z",
      "2027-03-31T01:00:00.000Z",
      "2027-05-31T01:00:00.000Z",
    ]);
  });

  it("counts COUNT from DTSTART, not from the window", () => {
    const rule = ruleOf("FREQ=WEEKLY;COUNT=5");
    const dtStart = new Date("2026-11-02T01:00:00Z");
    const all = expandRecurrence(rule, dtStart, "Asia/Seoul", window("2026-11-01T00:00:00Z", "2027-01-01T00:00:00Z"));
    expect(all).toHaveLength(5);
    const tail = expandRecurrence(rule, dtStart, "Asia/Seoul", window("2026-11-20T00:00:00Z", "2027-01-01T00:00:00Z"));
    expect(iso(tail)).toEqual(["2026-11-23T01:00:00.000Z", "2026-11-30T01:00:00.000Z"]);
  });

  it("stops at an inclusive UNTIL, UTC or date-only", () => {
    const dtStart = new Date("2026-11-10T01:00:00Z");
    const range = window("2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z");
    const utc = expandRecurrence(ruleOf("FREQ=DAILY;UNTIL=20261112T010000Z"), dtStart, "Asia/Seoul", range);
    expect(iso(utc)).toEqual(["2026-11-10T01:00:00.000Z", "2026-11-11T01:00:00.000Z", "2026-11-12T01:00:00.000Z"]);
    const split = expandRecurrence(ruleOf("FREQ=DAILY;UNTIL=20261112T005959Z"), dtStart, "Asia/Seoul", range);
    expect(split).toHaveLength(2);
    const dateOnly = expandRecurrence(ruleOf("FREQ=DAILY;UNTIL=20261112"), dtStart, "Asia/Seoul", range);
    expect(dateOnly).toHaveLength(3);
    expect(expandRecurrence(ruleOf("FREQ=DAILY;UNTIL=20261109"), dtStart, "Asia/Seoul", range)).toEqual([]);
  });

  it("returns only the occurrences inside a 62-day window of a long series", () => {
    const dates = expandRecurrence(
      ruleOf("FREQ=DAILY"),
      new Date("2020-01-01T00:00:00Z"),
      "Asia/Seoul",
      window("2026-11-01T00:00:00Z", "2027-01-02T00:00:00Z"),
    );
    expect(dates).toHaveLength(62);
    expect(dates[0].toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(dates[61].toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("walks a COUNT series from DTSTART for years before the window", () => {
    const dates = expandRecurrence(
      ruleOf("FREQ=DAILY;COUNT=5000"),
      new Date("2015-01-01T00:00:00Z"),
      "UTC",
      window("2026-01-01T00:00:00Z", "2026-01-04T00:00:00Z"),
    );
    expect(iso(dates)).toEqual(["2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z", "2026-01-03T00:00:00.000Z"]);
  });

  it("cuts a COUNT series that needs too many steps to reach the window, quickly", () => {
    const range = window("2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z");
    const cpuMs = cpuClock();
    const everyDay = expandRecurrence(
      ruleOf("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU;COUNT=999999"),
      new Date("0100-01-01T00:00:00Z"),
      "Asia/Seoul",
      range,
    );
    const daily = expandRecurrence(
      ruleOf("FREQ=DAILY;COUNT=999999"),
      new Date("1760-01-01T00:00:00Z"),
      "Asia/Seoul",
      range,
    );
    expect([everyDay, daily]).toEqual([[], []]);
    expect(cpuMs()).toBeLessThan(1_000);
  });

  it("respects the limit", () => {
    const range = window("2026-01-01T00:00:00Z", "2030-01-01T00:00:00Z");
    const dtStart = new Date("2026-01-01T00:00:00Z");
    expect(expandRecurrence(ruleOf("FREQ=DAILY"), dtStart, "Asia/Seoul", range)).toHaveLength(500);
    expect(expandRecurrence(ruleOf("FREQ=DAILY"), dtStart, "Asia/Seoul", range, 7)).toHaveLength(7);
  });

  it("expands yearly rules, skipping a missing February 29th", () => {
    const leap = expandRecurrence(
      ruleOf("FREQ=YEARLY"),
      new Date("2028-02-29T01:00:00Z"),
      "Asia/Seoul",
      window("2028-01-01T00:00:00Z", "2037-01-01T00:00:00Z"),
    );
    expect(iso(leap)).toEqual(["2028-02-29T01:00:00.000Z", "2032-02-29T01:00:00.000Z", "2036-02-29T01:00:00.000Z"]);
    const thanksgiving = expandRecurrence(
      ruleOf("FREQ=YEARLY;BYMONTH=11;BYDAY=4TH"),
      new Date("2026-11-26T17:00:00Z"),
      "America/New_York",
      window("2026-01-01T00:00:00Z", "2029-01-01T00:00:00Z"),
    );
    expect(iso(thanksgiving)).toEqual([
      "2026-11-26T17:00:00.000Z",
      "2027-11-25T17:00:00.000Z",
      "2028-11-23T17:00:00.000Z",
    ]);
  });

  it("returns nothing instead of throwing on bad input", () => {
    const range = window("2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z");
    expect(expandRecurrence(ruleOf("FREQ=DAILY"), new Date(Number.NaN), "Asia/Seoul", range)).toEqual([]);
    expect(
      expandRecurrence(ruleOf("FREQ=DAILY;COUNT=2"), new Date("2026-11-10T00:00:00Z"), "Not/AZone", range),
    ).toHaveLength(2);
  });
});

describe("describeRRule", () => {
  const cases: [string, string, string][] = [
    ["FREQ=DAILY", "매일", "daily"],
    ["FREQ=WEEKLY;BYDAY=TH,TU", "매주 화·목", "weekly on Tue, Thu"],
    ["FREQ=WEEKLY;INTERVAL=2;BYDAY=MO", "2주마다 월요일", "every 2 weeks on Mon"],
    ["FREQ=MONTHLY;BYDAY=2TU", "매월 둘째 화요일", "monthly on the second Tuesday"],
    ["FREQ=MONTHLY;BYDAY=-1FR", "매월 마지막 금요일", "monthly on the last Friday"],
    ["FREQ=MONTHLY;BYMONTHDAY=15;COUNT=3", "매월 15일, 3회", "monthly on day 15, 3 times"],
    ["FREQ=YEARLY;BYMONTH=11;BYDAY=4TH", "매년 11월 넷째 목요일", "annually on the fourth Thursday of Nov"],
    ["FREQ=DAILY;UNTIL=20261231", "매일, 2026년 12월 31일까지", "daily, until Dec 31, 2026"],
  ];
  for (const [text, ko, en] of cases) {
    it(text, () => {
      expect(describeRRule(ruleOf(text), "ko")).toBe(ko);
      expect(describeRRule(ruleOf(text), "en")).toBe(en);
    });
  }

  it("reads a UTC UNTIL on the event's own calendar day", () => {
    const rule: RRule = ruleOf("FREQ=DAILY;UNTIL=20261231T235959Z");
    expect(describeRRule(rule, "ko")).toBe("매일, 2026년 12월 31일까지");
    expect(describeRRule(rule, "ko", "Asia/Seoul")).toBe("매일, 2027년 1월 1일까지");
  });
});

describe("rules written to hold the server", () => {
  it("reads a day named many times once", () => {
    expect(parseRRule("FREQ=WEEKLY;BYDAY=MO,MO,WE,MO")?.byDay.map(({ weekday }) => weekday)).toEqual(["MO", "WE"]);
  });

  it("finishes on a hundred thousand days and on long counted series, in a process that can be stopped", () => {
    const script = `const { expandRecurrence, parseRRule } = await import(${JSON.stringify(`${import.meta.dir}/recurrence.ts`)});
const window = { from: new Date("2026-12-01"), to: new Date("2036-12-01") };
const expand = (text, start) => expandRecurrence(parseRRule(text), new Date(start), "Asia/Seoul", window, 16);
expand("FREQ=YEARLY;BYDAY=" + Array(100_000).fill("1MO").join(","), "2026-01-01");
for (let idx = 0; idx < 100; idx += 1) expand("FREQ=DAILY;COUNT=999999", "1980-01-01");`;
    const child = Bun.spawnSync([process.execPath, "-e", script], {
      timeout: 5_000,
      stdout: "ignore",
      stderr: "ignore",
    });
    expect(child.exitCode).toBe(0);
  }, 20_000);
});
