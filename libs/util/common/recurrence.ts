export type RRuleFreq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
export type RRuleWeekday = "SU" | "MO" | "TU" | "WE" | "TH" | "FR" | "SA";

export interface RRuleDay {
  weekday: RRuleWeekday;
  nth: number | null;
}

export interface RRuleUntil {
  at: Date;
  isDate: boolean;
}

export interface RRule {
  freq: RRuleFreq;
  interval: number;
  byDay: RRuleDay[];
  byMonthDay: number[];
  byMonth: number[];
  weekStart: RRuleWeekday;
  count: number | null;
  until: RRuleUntil | null;
}

export interface RecurrenceWindow {
  from: Date;
  to: Date;
}

interface WallClock {
  day: number;
  time: number;
}

interface Period {
  first: number;
  days: number[];
}

const freqs = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const;
const weekdays = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
const supportedKeys = new Set(["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "BYMONTH", "WKST", "COUNT", "UNTIL"]);
const dayMs = 86_400_000;
//? A thousand years of months or years, which a rule that matches in none of them walks to the end.
const maxPeriods: Record<RRuleFreq, number> = { DAILY: 100_000, WEEKLY: 100_000, MONTHLY: 12_000, YEARLY: 1_000 };
//? A COUNT rule walks from DTSTART, and each step costs Intl calls on the caller's thread; past this the series is cut.
const maxStepsBeforeWindow = 20_000;

const mod = (value: number, by: number) => ((value % by) + by) % by;
const dayOf = (year: number, month0: number, date: number) => Date.UTC(year, month0, date) / dayMs;
const dateOf = (day: number) => new Date(day * dayMs);
const weekdayIdx = (day: number) => dateOf(day).getUTCDay();
const daysInMonth = (year: number, month0: number) => new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
const pad = (value: number, width = 2) => String(value).padStart(width, "0");

const positiveOf = (text: string) => (/^\d{1,6}$/.test(text) && Number(text) > 0 ? Number(text) : undefined);
const signedOf = (max: number) => (text: string) => {
  const value = Number(text);
  return /^[+-]?\d{1,2}$/.test(text) && value !== 0 && Math.abs(value) <= max ? value : undefined;
};
const monthOf = (text: string) => {
  const value = positiveOf(text);
  return value !== undefined && value <= 12 ? value : undefined;
};
const weekdayOf = (text: string) => weekdays.find((weekday) => weekday === text);
const ruleDayOf = (text: string): RRuleDay | undefined => {
  const match = /^([+-]?\d{1,2})?([A-Z]{2})$/.exec(text);
  const weekday = match ? weekdayOf(match[2]) : undefined;
  if (!match || !weekday) return undefined;
  const nth = match[1] ? Number(match[1]) : null;
  return nth === 0 ? undefined : { weekday, nth };
};
const listOf =
  <T>(parse: (text: string) => T | undefined) =>
  (text: string) => {
    const items = [...new Set(text.split(","))].map(parse);
    return items.every((item): item is T => item !== undefined) ? items : undefined;
  };
const untilOf = (text: string): RRuleUntil | undefined => {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z)?$/.exec(text);
  if (!match) return undefined;
  const [year, month, date, hour, minute, second] = match.slice(1).map((part) => Number(part ?? 0));
  const at = new Date(Date.UTC(year, month - 1, date, hour, minute, second));
  const isValid = at.getUTCMonth() === month - 1 && at.getUTCDate() === date && hour < 24 && minute < 60 && second < 60;
  return isValid ? { at, isDate: match[4] === undefined } : undefined;
};

const isCoherent = (rule: RRule) => {
  const nthMax = rule.freq === "MONTHLY" || rule.byMonth.length ? 5 : 53;
  const isNthAllowed = rule.freq === "MONTHLY" || rule.freq === "YEARLY";
  return (
    rule.byDay.every(({ nth }) => nth === null || (isNthAllowed && Math.abs(nth) <= nthMax)) &&
    !(rule.freq === "WEEKLY" && rule.byMonthDay.length) &&
    !(rule.freq !== "YEARLY" && rule.byMonth.length) &&
    !(rule.count !== null && rule.until !== null)
  );
};

export const parseRRule = (text: string): RRule | null => {
  const parts = new Map<string, string>();
  for (const segment of text
    .trim()
    .toUpperCase()
    .replace(/^RRULE:/, "")
    .split(";")) {
    if (!segment) continue;
    const [key, value, ...rest] = segment.split("=");
    if (!key || !value || rest.length || parts.has(key) || !supportedKeys.has(key)) return null;
    parts.set(key, value);
  }
  const read = <T, F>(key: string, parse: (value: string) => T | undefined, fallback: F) => {
    const value = parts.get(key);
    return value === undefined ? fallback : parse(value);
  };
  const freq = freqs.find((candidate) => candidate === parts.get("FREQ"));
  const interval = read("INTERVAL", positiveOf, 1);
  const byDay = read("BYDAY", listOf(ruleDayOf), []);
  const byMonthDay = read("BYMONTHDAY", listOf(signedOf(31)), []);
  const byMonth = read("BYMONTH", listOf(monthOf), []);
  const weekStart = read("WKST", weekdayOf, "MO" as const);
  const count = read("COUNT", positiveOf, null);
  const until = read("UNTIL", untilOf, null);
  if (!freq || !interval || !byDay || !byMonthDay || !byMonth || !weekStart) return null;
  if (count === undefined || until === undefined) return null;
  const rule: RRule = { freq, interval, byDay, byMonthDay, byMonth, weekStart, count, until };
  return isCoherent(rule) ? rule : null;
};

const formatUntil = ({ at, isDate }: RRuleUntil) => {
  const date = `${pad(at.getUTCFullYear(), 4)}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}`;
  return isDate ? date : `${date}T${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}Z`;
};

export const formatRRule = (rule: RRule) =>
  [
    `FREQ=${rule.freq}`,
    rule.interval !== 1 && `INTERVAL=${rule.interval}`,
    rule.byMonth.length && `BYMONTH=${rule.byMonth.join(",")}`,
    rule.byMonthDay.length && `BYMONTHDAY=${rule.byMonthDay.join(",")}`,
    rule.byDay.length && `BYDAY=${rule.byDay.map(({ weekday, nth }) => `${nth ?? ""}${weekday}`).join(",")}`,
    rule.weekStart !== "MO" && `WKST=${rule.weekStart}`,
    rule.count !== null && `COUNT=${rule.count}`,
    rule.until && `UNTIL=${formatUntil(rule.until)}`,
  ]
    .filter((part): part is string => typeof part === "string")
    .join(";");

const maxCachedZones = 512;
const formatters = new Map<string, Intl.DateTimeFormat>();
const formatterOf = (timeZone: string) => {
  const cached = formatters.get(timeZone);
  if (cached) return cached;
  const oldest = formatters.size >= maxCachedZones ? formatters.keys().next() : null;
  if (oldest && !oldest.done) formatters.delete(oldest.value);
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, formatter);
    return formatter;
  } catch {
    return null;
  }
};

const offsetAt = (formatter: Intl.DateTimeFormat, ms: number) => {
  const parts = formatter.formatToParts(new Date(ms));
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((item) => item.type === type)?.value);
  const wall = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
  return wall + mod(ms, 1000) - ms;
};

const wallOf = (formatter: Intl.DateTimeFormat, ms: number): WallClock => {
  const wall = ms + offsetAt(formatter, ms);
  const day = Math.floor(wall / dayMs);
  return { day, time: wall - day * dayMs };
};

const instantOf = (formatter: Intl.DateTimeFormat, wall: number) => {
  const before = wall - offsetAt(formatter, wall - dayMs);
  const after = wall - offsetAt(formatter, wall + dayMs);
  const fitting = [before, after].filter((ms) => ms + offsetAt(formatter, ms) === wall);
  // RFC 5545 3.3.5: a repeated wall time takes its first instant; a skipped one keeps the pre-gap offset (02:30 → 03:30).
  return fitting.length ? Math.min(...fitting) : before;
};

const isOnMonthDay = (day: number, byMonthDay: number[]) => {
  const date = dateOf(day);
  const total = daysInMonth(date.getUTCFullYear(), date.getUTCMonth());
  return byMonthDay.some((value) => (value > 0 ? value : total + 1 + value) === date.getUTCDate());
};

const weekdaysIn = (first: number, last: number, byDay: RRuleDay[]) => {
  const firstIdx = weekdayIdx(first);
  return byDay.flatMap(({ weekday, nth }) => {
    const start = first + mod(weekdays.indexOf(weekday) - firstIdx, 7);
    const total = Math.floor((last - start) / 7) + 1;
    if (nth === null) return Array.from({ length: total }, (_, idx) => start + idx * 7);
    const idx = nth > 0 ? nth - 1 : total + nth;
    return idx >= 0 && idx < total ? [start + idx * 7] : [];
  });
};

const selectDays = (first: number, last: number, byDay: RRuleDay[], byMonthDay: number[]) => {
  const days = byDay.length
    ? [...new Set(weekdaysIn(first, last, byDay))].sort((a, b) => a - b)
    : Array.from({ length: last - first + 1 }, (_, idx) => first + idx);
  return byMonthDay.length ? days.filter((day) => isOnMonthDay(day, byMonthDay)) : days;
};

const monthDays = (rule: RRule, year: number, month0: number, defaultDate: number) => {
  const first = dayOf(year, month0, 1);
  const total = daysInMonth(year, month0);
  if (rule.byDay.length || rule.byMonthDay.length)
    return selectDays(first, first + total - 1, rule.byDay, rule.byMonthDay);
  return defaultDate <= total ? [first + defaultDate - 1] : [];
};

const periodOf = (rule: RRule, startDay: number, interval: number, idx: number): Period => {
  const start = dateOf(startDay);
  const [year, month0, date] = [start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()];
  if (rule.freq === "DAILY") {
    const day = startDay + idx * interval;
    const isMatching =
      (!rule.byDay.length && !rule.byMonthDay.length) || selectDays(day, day, rule.byDay, rule.byMonthDay).length > 0;
    const isInMonth = !rule.byMonth.length || rule.byMonth.includes(dateOf(day).getUTCMonth() + 1);
    return { first: day, days: isMatching && isInMonth ? [day] : [] };
  }
  if (rule.freq === "WEEKLY") {
    const weekStartIdx = weekdays.indexOf(rule.weekStart);
    const first = startDay - mod(weekdayIdx(startDay) - weekStartIdx, 7) + idx * interval * 7;
    const offsets = rule.byDay.length
      ? rule.byDay.map(({ weekday }) => mod(weekdays.indexOf(weekday) - weekStartIdx, 7))
      : [mod(weekdayIdx(startDay) - weekStartIdx, 7)];
    return { first, days: [...new Set(offsets)].sort((a, b) => a - b).map((offset) => first + offset) };
  }
  if (rule.freq === "MONTHLY") {
    const months = year * 12 + month0 + idx * interval;
    const [periodYear, periodMonth0] = [Math.floor(months / 12), mod(months, 12)];
    return { first: dayOf(periodYear, periodMonth0, 1), days: monthDays(rule, periodYear, periodMonth0, date) };
  }
  const periodYear = year + idx * interval;
  const first = dayOf(periodYear, 0, 1);
  if (rule.byMonth.length)
    return {
      first,
      days: [...new Set(rule.byMonth)]
        .sort((a, b) => a - b)
        .flatMap((month) => monthDays(rule, periodYear, month - 1, date)),
    };
  if (!rule.byDay.length && !rule.byMonthDay.length) return { first, days: monthDays(rule, periodYear, month0, date) };
  return { first, days: selectDays(first, dayOf(periodYear + 1, 0, 1) - 1, rule.byDay, rule.byMonthDay) };
};

const periodIdxBefore = (rule: RRule, startDay: number, interval: number, day: number) => {
  const [start, target] = [dateOf(startDay), dateOf(day)];
  const years = target.getUTCFullYear() - start.getUTCFullYear();
  const spans: Record<RRuleFreq, number> = {
    DAILY: day - startDay,
    WEEKLY: Math.floor((day - startDay) / 7) - 1,
    MONTHLY: years * 12 + target.getUTCMonth() - start.getUTCMonth(),
    YEARLY: years,
  };
  return Math.max(0, Math.floor(spans[rule.freq] / interval) - 1);
};

export const expandRecurrence = (
  rule: RRule,
  dtStart: Date,
  timeZone: string,
  window: RecurrenceWindow,
  limit = 500,
): Date[] => {
  const formatter = formatterOf(timeZone) ?? formatterOf("UTC");
  const [startMs, fromMs, toMs] = [dtStart.getTime(), window.from.getTime(), window.to.getTime()];
  if (!formatter || [startMs, fromMs, toMs].some(Number.isNaN) || fromMs >= toMs || limit <= 0) return [];
  const interval = Math.max(1, Math.floor(rule.interval) || 1);
  const start = wallOf(formatter, startMs);
  const untilMs = rule.until && !rule.until.isDate ? rule.until.at.getTime() : Number.POSITIVE_INFINITY;
  const untilDay = rule.until?.isDate ? Math.floor(rule.until.at.getTime() / dayMs) : Number.POSITIVE_INFINITY;
  const lastDay = Math.min(untilDay, wallOf(formatter, toMs).day + 1);
  const occurrences: Date[] = [];
  let counted = 0;
  let stepsBefore = 0;
  const take = (ms: number) => {
    if (ms > untilMs || ms >= toMs || (rule.count !== null && counted >= rule.count)) return false;
    counted += 1;
    if (ms >= fromMs) occurrences.push(new Date(ms));
    else if (++stepsBefore > maxStepsBeforeWindow) return false;
    return occurrences.length < limit;
  };
  // RFC 5545 3.8.5.3: DTSTART is always the first occurrence and counts toward COUNT, even off-pattern.
  if (start.day > untilDay || !take(startMs)) return occurrences;
  const fromDay = wallOf(formatter, fromMs).day;
  const firstIdx = rule.count === null ? periodIdxBefore(rule, start.day, interval, fromDay) : 0;
  for (let idx = firstIdx; idx < firstIdx + maxPeriods[rule.freq]; idx++) {
    const period = periodOf(rule, start.day, interval, idx);
    if (period.first > lastDay || (period.first < fromDay && ++stepsBefore > maxStepsBeforeWindow)) break;
    for (const day of period.days) {
      if (day <= start.day) continue;
      //? No time zone moves a day by two, so a counted day this far back needs none of the Intl calls to be passed.
      if (rule.count !== null && day < fromDay - 2) {
        if (counted >= rule.count || ++stepsBefore > maxStepsBeforeWindow) return occurrences;
        counted += 1;
        continue;
      }
      if (day > untilDay || !take(instantOf(formatter, day * dayMs + start.time))) return occurrences;
    }
  }
  return occurrences;
};

const koWeekdays: Record<RRuleWeekday, string> = {
  SU: "일",
  MO: "월",
  TU: "화",
  WE: "수",
  TH: "목",
  FR: "금",
  SA: "토",
};
const enWeekdays: Record<RRuleWeekday, string> = {
  SU: "Sunday",
  MO: "Monday",
  TU: "Tuesday",
  WE: "Wednesday",
  TH: "Thursday",
  FR: "Friday",
  SA: "Saturday",
};
const enMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const koOrdinals = ["첫째", "둘째", "셋째", "넷째", "다섯째"];
const enOrdinals = ["first", "second", "third", "fourth", "fifth"];
const displayOrder: RRuleWeekday[] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

const koOrdinalOf = (nth: number): string => {
  if (nth === -1) return "마지막";
  if (nth < 0) return `끝에서 ${koOrdinalOf(-nth)}`;
  return koOrdinals[nth - 1] ?? `${nth}번째`;
};
const enOrdinalOf = (nth: number): string => {
  if (nth === -1) return "last";
  if (nth < 0) return `${enOrdinalOf(-nth)} to last`;
  const suffix = nth % 100 >= 11 && nth % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][nth % 10] ?? "th");
  return enOrdinals[nth - 1] ?? `${nth}${suffix}`;
};

const describeKo = (rule: RRule, until: Date | null) => {
  const units: Record<RRuleFreq, [string, string]> = {
    DAILY: ["매일", "일마다"],
    WEEKLY: ["매주", "주마다"],
    MONTHLY: ["매월", "개월마다"],
    YEARLY: ["매년", "년마다"],
  };
  const [every, unit] = units[rule.freq];
  const plainDays = rule.byDay.filter(({ nth }) => nth === null).map(({ weekday }) => weekday);
  const plain = displayOrder.filter((weekday) => plainDays.includes(weekday));
  return [
    rule.interval === 1 ? every : `${rule.interval}${unit}`,
    rule.byMonth.map((month) => `${month}월`).join("·"),
    rule.byMonthDay
      .map((value) => (value > 0 ? `${value}일` : value === -1 ? "마지막 날" : `끝에서 ${-value}번째 날`))
      .join("·"),
    plain.length === 1 ? `${koWeekdays[plain[0]]}요일` : plain.map((weekday) => koWeekdays[weekday]).join("·"),
    rule.byDay
      .flatMap(({ weekday, nth }) => (nth === null ? [] : [`${koOrdinalOf(nth)} ${koWeekdays[weekday]}요일`]))
      .join(", "),
  ]
    .filter(Boolean)
    .join(" ")
    .concat(rule.count !== null ? `, ${rule.count}회` : "")
    .concat(until ? `, ${until.getUTCFullYear()}년 ${until.getUTCMonth() + 1}월 ${until.getUTCDate()}일까지` : "");
};

const describeEn = (rule: RRule, until: Date | null) => {
  const units: Record<RRuleFreq, [string, string]> = {
    DAILY: ["daily", "days"],
    WEEKLY: ["weekly", "weeks"],
    MONTHLY: ["monthly", "months"],
    YEARLY: ["annually", "years"],
  };
  const [every, unit] = units[rule.freq];
  const plainDays = rule.byDay.filter(({ nth }) => nth === null).map(({ weekday }) => weekday);
  const plain = displayOrder.filter((weekday) => plainDays.includes(weekday));
  const nthDays = rule.byDay.flatMap(({ weekday, nth }) =>
    nth === null ? [] : [`the ${enOrdinalOf(nth)} ${enWeekdays[weekday]}`],
  );
  const positiveDays = rule.byMonthDay.filter((value) => value > 0);
  const on = [
    plain.map((weekday) => enWeekdays[weekday].slice(0, 3)).join(", "),
    nthDays.join(", "),
    positiveDays.length ? `day ${positiveDays.join(", ")}` : "",
    ...rule.byMonthDay.filter((value) => value < 0).map((value) => `the ${enOrdinalOf(value)} day`),
  ].filter(Boolean);
  const months = rule.byMonth.map((month) => enMonths[month - 1]).join(", ");
  return [
    rule.interval === 1 ? every : `every ${rule.interval} ${unit}`,
    on.length ? `on ${on.join(" and ")}` : "",
    months ? `${on.length ? "of" : "in"} ${months}` : "",
  ]
    .filter(Boolean)
    .join(" ")
    .concat(rule.count === null ? "" : rule.count === 1 ? ", once" : `, ${rule.count} times`)
    .concat(until ? `, until ${enMonths[until.getUTCMonth()]} ${until.getUTCDate()}, ${until.getUTCFullYear()}` : "");
};

export const describeRRule = (rule: RRule, locale: "ko" | "en", timeZone = "UTC") => {
  const formatter = formatterOf(timeZone) ?? formatterOf("UTC");
  const until =
    rule.until && !rule.until.isDate && formatter
      ? dateOf(wallOf(formatter, rule.until.at.getTime()).day)
      : rule.until?.at;
  return locale === "ko" ? describeKo(rule, until ?? null) : describeEn(rule, until ?? null);
};
