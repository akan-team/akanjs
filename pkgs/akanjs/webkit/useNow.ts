"use client";
import type { Dayjs } from "akanjs/base";
import { useCallback, useState, useSyncExternalStore } from "react";
import { NowClock } from "./nowClock";

/**
 * The time a component draws by. On the server, and while React takes the server's HTML over, it is the moment the
 * page was drawn at, also for a page out of a cache; right after that, and in an app without a server's HTML from the
 * start, it is the browser's clock.
 */
export const useNow = ({
  every,
}: {
  /** Reads the clock again every so many milliseconds, counted from midnight. Left out, only when a new day begins. */
  every?: number;
} = {}): Dayjs => {
  const [clock] = useState(() => new NowClock());
  const follow = useCallback((onTurn: () => void) => clock.follow(onTurn, every), [clock, every]);
  return useSyncExternalStore(follow, clock.now, clock.drawn);
};
