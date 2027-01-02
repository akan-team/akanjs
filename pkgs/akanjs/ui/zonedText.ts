import { dayjs } from "akanjs/base";
import { localizedText } from "./localizedText";
import { clockOf, readBy } from "./namedClock";

/** A moment, in milliseconds, as the clocks of a zone show it; null where this machine does not know the zone. */
export const zonedText = (
  at: number,
  { timeZone, lang, format }: { timeZone: string; lang: string; format: string },
) => {
  const clock = clockOf(timeZone);
  return clock && localizedText(readBy(clock, dayjs(at).locale(lang)), format);
};
