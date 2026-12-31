import { dayjs } from "akanjs/base";
import { ZoneClock } from "../base/zoneClock";
import { localizedText } from "./localizedText";

const clocks = new Map<string, ZoneClock>();
const unknownZones = new Set<string>();

const warnUnknownZone = (timeZone: string) => {
  if (process.env.NODE_ENV === "production" || unknownZones.has(timeZone)) return;
  unknownZones.add(timeZone);
  console.warn(
    `<Time> shows the visitor's own time: this ${typeof window === "undefined" ? "server" : "browser"} knows no time zone "${timeZone}". Name it as IANA does, such as Asia/Seoul.`,
  );
};

const clockOf = (timeZone: string) => {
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

/** A moment, in milliseconds, as the clocks of a zone show it; null where this machine does not know the zone. */
export const zonedText = (
  at: number,
  { timeZone, lang, format }: { timeZone: string; lang: string; format: string },
) => {
  const clock = clockOf(timeZone);
  if (!clock) return null;
  const offset = clock.offsetAt(at);
  const shown = new Date(at + offset);
  //? dayjs writes a date from these fields, which it fills by the machine's own zone.
  const date = Object.assign(dayjs(at).locale(lang), {
    $y: shown.getUTCFullYear(),
    $M: shown.getUTCMonth(),
    $D: shown.getUTCDate(),
    $W: shown.getUTCDay(),
    $H: shown.getUTCHours(),
    $m: shown.getUTCMinutes(),
    $s: shown.getUTCSeconds(),
    utcOffset: () => Math.round(offset / 60_000),
  });
  return localizedText(date, format);
};
