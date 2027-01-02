import { type Dayjs, dayjs } from "akanjs/base";
import relativeTime from "dayjs/plugin/relativeTime";
import { clockOf, readBy } from "./namedClock";

dayjs.extend(relativeTime);

export type RecentTimeRelativeUnit = "second" | "minute" | "hour" | "day" | "week" | "month" | "year";
export type RecentTimeRelativeStyle = "fromNow" | "always" | "auto";

export interface RecentTimeRelative {
  unit: RecentTimeRelativeUnit;
  /** Signed count in `unit`. Negative is past, positive is future, `0` is now. */
  count: number;
  date: Dayjs;
  now: Dayjs;
  defaultLabel: string;
}

export type RecentTimeRelativeFormat = RecentTimeRelativeStyle | ((relative: RecentTimeRelative) => string);

export interface RecentTimeLabelOption {
  lang: string;
  breakUnit?: Intl.RelativeTimeFormatUnit;
  format?: "full" | "auto";
  relative: RecentTimeRelativeFormat;
  timeZone?: string | null;
}

const daysOf = (date: Dayjs) => Date.UTC(date.year(), date.month(), date.date()) / 86_400_000;
const monthsOf = (date: Dayjs) => date.year() * 12 + date.month();

const resolveRecentTimeUnit = (date: Dayjs, now: Dayjs): Pick<RecentTimeRelative, "unit" | "count"> => {
  const ms = date.valueOf() - now.valueOf();
  if (ms === 0) return { unit: "second", count: 0 };
  const sign = ms > 0 ? 1 : -1;
  const secs = Math.abs(now.diff(date, "second"));
  if (secs < 60) return { unit: "second", count: sign * secs };
  const mins = Math.abs(now.diff(date, "minute"));
  if (mins < 60) return { unit: "minute", count: sign * mins };
  const days = Math.abs(daysOf(now) - daysOf(date));
  if (!days) return { unit: "hour", count: sign * Math.abs(now.diff(date, "hour")) };
  if (days < 7) return { unit: "day", count: sign * days };
  const months = Math.abs(monthsOf(now) - monthsOf(date));
  if (months < 1) return { unit: "week", count: sign * Math.max(1, Math.floor(days / 7)) };
  if (months < 12) return { unit: "month", count: sign * months };
  return { unit: "year", count: sign * Math.max(1, Math.abs(now.year() - date.year())) };
};

const formatRelativeLabel = (date: Dayjs, now: Dayjs, lang: string, relative: RecentTimeRelativeFormat) => {
  const defaultLabel = date.from(now);
  if (relative === "fromNow") return defaultLabel;
  const { unit, count } = resolveRecentTimeUnit(date, now);
  if (typeof relative === "function") return relative({ unit, count, date, now, defaultLabel });
  if (count === 0) return new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(0, "second");
  return new Intl.RelativeTimeFormat(lang, { numeric: relative }).format(count, unit);
};

const relativeLimits = [
  ["second", 1000, 60],
  ["minute", 1000 * 60, 60],
  ["hour", 1000 * 3600, 24],
  ["day", 1000 * 3600 * 24, 7],
  ["week", 1000 * 3600 * 24 * 7, 4],
  ["month", 1000 * 3600 * 24 * 30, 12],
] as const;

const isRelativeDisplay = (diffMs: number, breakUnit?: Intl.RelativeTimeFormatUnit) => {
  for (const [unit, unitMs, limit] of relativeLimits) {
    if (breakUnit === unit) return false;
    if (Math.abs(Math.floor(diffMs / unitMs)) < limit) return true;
  }
  return breakUnit !== "year";
};

const dateFormatOf = (date: Dayjs, now: Dayjs, format: "full" | "auto") => {
  if (format === "full") return "YY-MM-DD HH:mm";
  if (now.year() !== date.year()) return "YYYY-MM-DD";
  return now.month() !== date.month() || now.date() !== date.date() ? "MM-DD" : "HH:mm";
};

/** The relative label of a time at `now`, both in milliseconds, or null past `breakUnit`. */
export const recentTimeRelativeLabel = (
  at: number,
  now: number,
  { lang, breakUnit, relative, timeZone }: RecentTimeLabelOption,
): string | null => {
  const clock = clockOf(timeZone);
  const shownAt = readBy(clock, dayjs(now));
  const date = readBy(clock, dayjs(at).locale(lang));
  return isRelativeDisplay(shownAt.diff(date), breakUnit) ? formatRelativeLabel(date, shownAt, lang, relative) : null;
};

/** What `RecentTime` shows for a time at `now`, both in milliseconds. */
export const recentTimeLabel = (at: number, now: number, option: RecentTimeLabelOption): string => {
  const clock = clockOf(option.timeZone);
  const date = readBy(clock, dayjs(at).locale(option.lang));
  return (
    recentTimeRelativeLabel(at, now, option) ??
    date.format(dateFormatOf(date, readBy(clock, dayjs(now)), option.format ?? "auto"))
  );
};
