import { describe, expect, test } from "bun:test";
import { recentTimeLabel } from "./recentTimeLabel";

const midnight = new Date(2026, 11, 25).valueOf();
const minute = 60_000;
const label = (at: number, now: number, lang: string, relative: "always" | "auto") =>
  recentTimeLabel(at, now, { lang, relative });

describe("the label of a time on the other side of midnight", () => {
  test("counts seconds and minutes within the hour", () => {
    const now = midnight + 2 * minute;
    expect(label(now - 3 * minute, now, "en", "always")).toBe("3 minutes ago");
    expect(label(now - 3 * minute, now, "ko", "auto")).toBe("3분 전");
    expect(label(midnight - 10_000, midnight + 10_000, "en", "always")).toBe("20 seconds ago");
    expect(label(midnight + 5 * minute, midnight - 5 * minute, "en", "auto")).toBe("in 10 minutes");
  });

  test("names the day from an hour on", () => {
    const now = midnight + 2 * minute;
    expect(label(now - 59 * minute, now, "en", "auto")).toBe("59 minutes ago");
    expect(label(now - 60 * minute, now, "en", "auto")).toBe("yesterday");
    expect(label(now - 60 * minute, now, "ko", "always")).toBe("1일 전");
  });

  test("hands a function the unit and the count of the label", () => {
    const now = midnight + 2 * minute;
    const seen = recentTimeLabel(now - 3 * minute, now, {
      lang: "ko",
      relative: ({ unit, count, defaultLabel }) => `${count} ${unit} ${defaultLabel}`,
    });
    expect(seen).toBe("-3 minute 3분 전");
  });

  test("counts the days of the zone it is given", () => {
    const at = Date.parse("2027-03-28T20:00:00Z");
    const now = at + 180 * minute;
    const inZone = (timeZone: string) => recentTimeLabel(at, now, { lang: "en", relative: "auto", timeZone });
    expect(inZone("Europe/Berlin")).toBe("yesterday");
    expect(inZone("America/New_York")).toBe("3 hours ago");
    expect(inZone("Asia/Seoul")).toBe("3 hours ago");
  });

  test("counts the day that has no midnight", () => {
    const own = process.env.TZ;
    process.env.TZ = "Africa/Cairo";
    const at = Date.parse("2026-04-24T19:17:00+03:00");
    expect(label(at, at + 300 * minute, "en", "auto")).toBe("yesterday");
    process.env.TZ = own;
  });
});
