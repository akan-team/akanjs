import { type Dayjs, dayjs } from "akanjs/base";
import advancedFormat from "dayjs/plugin/advancedFormat";
import calendar from "dayjs/plugin/calendar";
import customParseFormat from "dayjs/plugin/customParseFormat";
import isoWeek from "dayjs/plugin/isoWeek";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";

for (const plugin of [utc, timezone, customParseFormat, isoWeek, advancedFormat, calendar]) dayjs.extend(plugin);

const format = "YYYY-MM-DD HH:mm:ss.SSS dddd Z";
const units = ["year", "month", "week", "day", "hour", "minute", "second"] as const;
const hourMs = 3_600_000;
/** The hours around each time the clocks of New York, Seoul, Lord Howe and Beirut turn, and a plain day. */
const turns = ["2026-03-08T07:00Z", "2026-11-01T06:00Z", "1988-05-07T15:00Z", "2026-04-04T15:00Z", "2026-03-28T22:00Z"];
const moments = [...turns, "2026-12-24T15:42:10.123Z", "1969-07-20T20:17:40Z", "0000-01-03T00:00Z"].flatMap((at) =>
  [-25, -1.5, -1, -0.5, 0, 0.5, 1, 26].map((hours) => Date.parse(at) + hours * hourMs),
);
const shown = (date: Dayjs) => `${date.format(format)} = ${date.isValid() ? date.toISOString() : ""}`;

const walls = moments.flatMap((at) => {
  const wall = new Date(at).toISOString().slice(0, 19);
  return [wall, wall.replace("T", " "), wall.slice(0, 16), wall.slice(0, 10), wall.slice(0, 7)];
});
const written = [
  "2026-03-08T02:30:00+09:00",
  "2026-03-08T02:30:00Z",
  "Mar 8, 2026 02:30:00",
  "Mar 8, 2026 02:30:00 GMT",
  "3/8/2026, 2:30:00 AM",
  "Sun Mar 08 2026 02:30:00 GMT-0500 (EST)",
  "never",
];
const texts = [...walls, ...written].map((text) => `${text} -> ${shown(dayjs(text))}`);
const formatted = [
  ...["08/03/2026 02:30", "01/11/2026 01:30", "26/12/2026 00:00"].map((text) => dayjs(text, "DD/MM/YYYY HH:mm", true)),
  dayjs("2026-03-08 02:30 +0900", "YYYY-MM-DD HH:mm ZZ"),
  dayjs("1772933400", "X"),
  dayjs.utc("2026-03-08 02:30"),
  dayjs.tz("2026-03-08 02:30", "Europe/Paris"),
  dayjs.tz("2026-03-08 02:30", dayjs.tz.guess()),
].map(shown);

const moved = moments.flatMap((at) => {
  const date = dayjs(at);
  const plain = date.toDate();
  return [
    shown(date),
    ...units.flatMap((unit) => [
      shown(date.startOf(unit)),
      shown(date.endOf(unit)),
      shown(date.add(1, unit)),
      shown(date.subtract(3, unit)),
      dayjs(at + 40 * 24 * hourMs).diff(date, unit, true),
    ]),
    shown(date.startOf("isoWeek")),
    shown(date.set("hour", 2).set("minute", 30)),
    shown(date.set("month", 1).set("date", 29)),
    shown(date.utc()),
    shown(date.utcOffset(330)),
    shown(date.tz("Europe/Paris")),
    shown(date.tz()),
    shown(date.tz("Australia/Lord_Howe").startOf("day")),
    [
      date.isoWeek(),
      date.daysInMonth(),
      date.day(),
      date.utcOffset(),
      date.format("Do Q z zzz"),
      date.isSame(at, "day"),
    ],
    date.calendar(dayjs(at + hourMs)),
    [plain.getFullYear(), plain.getMonth(), plain.getDate(), plain.getDay(), plain.getHours(), plain.getMinutes()],
    [plain.getTimezoneOffset(), plain.toLocaleString("en-US"), plain.toLocaleDateString("ko", { dateStyle: "full" })],
    plain.toLocaleTimeString("en-US", { timeZone: "Asia/Tokyo" }),
    [plain instanceof Date, dayjs(plain).isSame(date), new Date(plain).getTime(), JSON.stringify({ date, plain })],
  ].map(String);
});
process.stdout.write(JSON.stringify([...texts, ...formatted, ...moved]));
