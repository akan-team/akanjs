import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import { type DesktopContext, limitExternalOpens } from "../../../packages/desktop/src/plugin.ts";
import manifest from "../native-plugin.json";
import { checkEvent, ics } from "../src/common.ts";
import { createDesktopCalendar } from "../src/desktop.ts";
import { calendar } from "../src/index.ts";

limitExternalOpens(false);

let host: MockHost | null = null;
afterEach(() => {
  host?.uninstall();
  host = null;
});

const codeOf = (run: () => unknown) => {
  try {
    run();
    return null;
  } catch (e) {
    return (e as { code?: string }).code;
  }
};

const start = Date.UTC(2027, 0, 14, 9);
const end = Date.UTC(2027, 0, 14, 10, 30);

describe("calendar", () => {
  test("an event needs a title and an end that is not before its start", () => {
    expect(checkEvent({ title: " Dentist ", start, end: start })).toMatchObject({ title: "Dentist", allDay: false });
    for (const bad of [
      undefined,
      { start, end },
      { title: " ", start, end },
      { title: "Dentist", start },
      { title: "Dentist", start: "2027-01-14", end },
      { title: "Dentist", start: Number.NaN, end },
      { title: "Dentist", start, end: 9e15 },
      { title: "Dentist", start: end, end: start },
      { title: "Dentist", start, end, allDay: "yes" },
      { title: "Dentist", start, end, location: 4 },
      { title: "Dentist", start, end, alertMinutes: -5 },
      { title: "Dentist", start, end, alertMinutes: 1.5 },
    ])
      expect(codeOf(() => checkEvent(bad))).toBe("INVALID_ARGS");
  });

  test("iCalendar: moments in UTC, and no text of an event becomes a line of its own", () => {
    const event = {
      title: "Dentist",
      start,
      end,
      location: "Main street 4, 2nd floor",
      notes: "Bring\nEND:VEVENT",
      alertMinutes: 30,
    };
    expect(ics(event, "u-1", start - 1000).split("\r\n")).toEqual([
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Akan.js//calendar//EN",
      "BEGIN:VEVENT",
      "UID:u-1",
      "DTSTAMP:20270114T085959Z",
      "DTSTART:20270114T090000Z",
      "DTEND:20270114T103000Z",
      "SUMMARY:Dentist",
      "LOCATION:Main street 4\\, 2nd floor",
      "DESCRIPTION:Bring\\nEND:VEVENT",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "DESCRIPTION:Dentist",
      "TRIGGER:-PT30M",
      "END:VALARM",
      "END:VEVENT",
      "END:VCALENDAR",
      "",
    ]);
  });

  test("iCalendar: whole days are the device's days, and the last one counts", () => {
    const days = (first: Date, last: Date) =>
      ics({ title: "Trip", start: first.getTime(), end: last.getTime(), allDay: true }, "u-1", start)
        .split("\r\n")
        .filter((line) => line.startsWith("DT") && !line.startsWith("DTSTAMP"));
    expect(days(new Date(2027, 0, 14, 23, 30), new Date(2027, 0, 14, 23, 30))).toEqual([
      "DTSTART;VALUE=DATE:20270114",
      "DTEND;VALUE=DATE:20270115",
    ]);
    expect(days(new Date(2026, 11, 30), new Date(2026, 11, 31, 1))).toEqual([
      "DTSTART;VALUE=DATE:20261230",
      "DTEND;VALUE=DATE:20270101",
    ]);
  });

  test("native hosts get the event as it is", async () => {
    const seen: unknown[] = [];
    host = installMockHost({
      platform: "ios",
      plugins: {
        calendar: {
          methods: {
            addEvent: (args) => {
              seen.push(args);
              return { result: "saved" };
            },
          },
        },
      },
    });
    expect(await calendar.addEvent({ title: "Dentist", start, end })).toEqual({ result: "saved" });
    expect(seen).toEqual([{ title: "Dentist", start, end }]);
  });

  test("desktops open an .ics file and cannot say what became of it", async () => {
    const opened: string[] = [];
    const plugin = createDesktopCalendar(async (path) => void opened.push(path));
    const ctx = { app: { id: `dev.akan.calendar-test-${process.pid}` } } as unknown as DesktopContext;
    expect(await plugin.methods.addEvent?.({ title: "Dentist", start, end }, ctx as never)).toEqual({
      result: "unknown",
    });
    const [file = ""] = opened;
    expect(basename(file)).toBe("event.ics");
    expect(readFileSync(file, "utf8")).toContain("SUMMARY:Dentist\r\n");
    await plugin.setup?.(ctx);
  });

  test("manifest: no permission and no usage text anywhere", () => {
    const plugin = { spec: "calendar", dir: `${import.meta.dir}/..`, manifest: manifest as never };
    for (const platform of ["ios", "android", "macos", "windows", "linux"] as const)
      expect(pluginDecls([plugin], platform)).toEqual({ calendar: { methods: ["addEvent"], events: [] } });
    expect("permissions" in manifest.android).toBe(false);
    expect("infoPlist" in manifest.ios).toBe(false);
  });
});
