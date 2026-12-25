import { dayjs } from "akanjs/base";
import { ZoneClock } from "../base/zoneClock";

const clocks = new Map<string, ZoneClock>();

const clockOf = (timeZone: string) => {
  const known = clocks.get(timeZone);
  if (known) return known;
  const clock = new ZoneClock(timeZone);
  clocks.set(timeZone, clock);
  return clock;
};

/** A moment, in milliseconds, as the clocks of a zone show it. */
export const zonedText = (
  at: number,
  { timeZone, lang, format }: { timeZone: string; lang: string; format: string },
) => {
  const offset = clockOf(timeZone).offsetAt(at);
  const shown = new Date(at + offset);
  //? dayjs writes a date from these fields, which it fills by the machine's own zone.
  return Object.assign(dayjs(at).locale(lang), {
    $y: shown.getUTCFullYear(),
    $M: shown.getUTCMonth(),
    $D: shown.getUTCDate(),
    $W: shown.getUTCDay(),
    $H: shown.getUTCHours(),
    $m: shown.getUTCMinutes(),
    $s: shown.getUTCSeconds(),
    utcOffset: () => Math.round(offset / 60_000),
  }).format(format);
};
