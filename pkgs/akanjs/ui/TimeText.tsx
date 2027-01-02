"use client";
import { dayjs } from "akanjs/base";
import { localizedText } from "./localizedText";
import { useIsHydrated } from "./useIsHydrated";

export interface TimeTextProps {
  /** The moment, in milliseconds. */
  at: number;
  lang: string;
  format: string;
  className?: string;
  /** The zone that was named and that the machine drawing this does not know. */
  unknownZone?: string;
}

export const TimeText = ({ at, lang, format, className, unknownZone }: TimeTextProps) => {
  const isOwn = useIsHydrated();
  return (
    //? Under `suppressHydrationWarning` React takes the server's text for its own, so only a new element is written anew.
    <time
      key={isOwn ? "own" : "server"}
      dateTime={new Date(at).toISOString()}
      className={className}
      data-unknown-zone={unknownZone}
      suppressHydrationWarning
    >
      {localizedText(dayjs(at).locale(lang), format)}
    </time>
  );
};
