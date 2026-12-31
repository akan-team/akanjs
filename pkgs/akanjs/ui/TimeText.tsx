"use client";
import { dayjs } from "akanjs/base";
import { useSyncExternalStore } from "react";
import { localizedText } from "./localizedText";

export interface TimeTextProps {
  /** The moment, in milliseconds. */
  at: number;
  lang: string;
  format: string;
  className?: string;
  /** The zone that was named and that the machine drawing this does not know. */
  unknownZone?: string;
}

const follow = () => () => undefined;

export const TimeText = ({ at, lang, format, className, unknownZone }: TimeTextProps) => {
  //? False on the server, and while React hydrates what it drew there in its own time zone.
  const isOwn = useSyncExternalStore(
    follow,
    () => true,
    () => false,
  );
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
