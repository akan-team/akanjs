"use client";
import { dayjs } from "akanjs/base";
import { useCallback, useState, useSyncExternalStore } from "react";
import { clockOf, readBy } from "./namedClock";
import { RecentClock } from "./recentClock";
import { recentTimeLabel, type RecentTimeLabelOption } from "./recentTimeLabel";
import { Tooltip } from "./Tooltip";

export interface RecentTimeTextProps extends RecentTimeLabelOption {
  /** The time, in milliseconds. */
  at: number;
  /** When a server component drew it, by the server's clock. */
  drawnAt?: number;
  /** The relative label a server component's own function gave, which cannot be called here. */
  wording?: string;
  className?: string;
}

export const RecentTimeText = ({
  at,
  drawnAt = 0,
  wording,
  lang,
  breakUnit,
  format,
  relative,
  timeZone,
  className,
}: RecentTimeTextProps) => {
  //? A device's clock behind the server's would put a row made just now into the future.
  const [behindMs] = useState(() => Math.max(0, drawnAt - Date.now()));
  const labelNow = () =>
    recentTimeLabel(at, Date.now() + behindMs, {
      lang,
      breakUnit,
      format,
      timeZone,
      relative: wording === undefined ? relative : () => wording,
    });
  const follow = useCallback((onTick: () => void) => RecentClock.follow(at, onTick), [at]);
  //? Null on the server, and while React hydrates what it drew there in its own time zone.
  const own = useSyncExternalStore(follow, labelNow, () => null);
  const tip = readBy(clockOf(timeZone), dayjs(at).locale(lang)).format(
    breakUnit === "second" ? "YYYY-MM-DD HH:mm:ss" : "YYYY-MM-DD HH:mm",
  );
  return (
    <Tooltip content={tip}>
      {/* Under `suppressHydrationWarning` the server's text stays while React takes it for its own, so the visitor's
          text is written only by an element of its own. */}
      <span key={own === null ? "server" : "own"} className={className} suppressHydrationWarning>
        {own ?? labelNow()}
      </span>
    </Tooltip>
  );
};
