"use client";
import { type Dayjs, dayjs } from "akanjs/base";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { NowClock } from "./nowClock";

const neverChanges = () => () => undefined;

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
  const [at, turn] = useState(useSyncExternalStore(neverChanges, clock.first, clock.drawn));
  useEffect(() => clock.shown(at), [clock, at]);
  useEffect(() => clock.follow(turn, every), [clock, every]);
  const locale = dayjs.locale();
  return useMemo(() => dayjs(at), [at, locale]);
};
