import { type Dayjs, dayjs } from "akanjs/base";
import { ZoneClock } from "../base/zoneClock";

const clocks = new Map<string, ZoneClock>();
const unknownZones = new Set<string>();

const warnUnknownZone = (timeZone: string) => {
  if (process.env.NODE_ENV === "production" || unknownZones.has(timeZone)) return;
  unknownZones.add(timeZone);
  console.warn(
    `A time is shown by the visitor's own clock: this ${typeof window === "undefined" ? "server" : "browser"} knows no time zone "${timeZone}". Name it as IANA does, such as Asia/Seoul.`,
  );
};

/** The clocks of a zone a component is given; null where it is given none, or one this machine does not know. */
export const clockOf = (timeZone: string | null | undefined) => {
  if (!timeZone) return null;
  const known = clocks.get(timeZone);
  if (known) return known;
  try {
    const clock = new ZoneClock(timeZone);
    clocks.set(timeZone, clock);
    return clock;
  } catch {
    warnUnknownZone(timeZone);
    return null;
  }
};

/** The same moment, whose fields, text and whole units (`startOf`, `isSame(…, "day")`) are those of `clock`. */
export const readBy = (clock: ZoneClock | null, date: Dayjs): Dayjs => {
  if (!clock || !date.isValid()) return date;
  const offset = clock.offsetAt(date.valueOf());
  const shown = new Date(date.valueOf() + offset);
  const [$y, $M, $D] = [shown.getUTCFullYear(), shown.getUTCMonth(), shown.getUTCDate()];
  const [$H, $m, $s] = [shown.getUTCHours(), shown.getUTCMinutes(), shown.getUTCSeconds()];
  //? dayjs fills these by the machine's own zone, and reads and writes a date from them.
  return Object.assign(date.clone(), {
    $y,
    $M,
    $D,
    $W: shown.getUTCDay(),
    $H,
    $m,
    $s,
    utcOffset: () => Math.round(offset / 60_000),
    startOf: (...unit: Parameters<Dayjs["startOf"]>) => {
      const cut = (fields: Date) =>
        dayjs(fields)
          .locale(date.locale())
          .startOf(...unit);
      //? The machine's own clocks may skip this very time: the day is cut from its noon, the time on a day they keep.
      const day = cut(new Date($y, $M, $D, 12)).format("YYYY-MM-DD");
      const time = cut(new Date(2000, 0, 1, $H, $m, $s, shown.getUTCMilliseconds())).format("HH:mm:ss.SSS");
      return readBy(clock, dayjs(clock.momentOf(Date.parse(`${day}T${time}Z`))).locale(date.locale()));
    },
  });
};
