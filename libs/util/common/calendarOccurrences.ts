import { expandRecurrence, formatRRule, parseRRule } from "./recurrence";
import { TimeSpan } from "./timeSpan";

export interface CalendarSeriesLike {
  id: string;
  startAt: Date;
  endAt: Date;
  timeZone: string;
  rrule: string | null;
  exDates: Date[];
  status: string;
  recurringEvent: string | null;
  originalStartAt: Date | null;
}

export interface CalendarInstance<T> {
  instanceId: string;
  source: T;
  seriesId: string;
  exceptionId: string | null;
  originalStartAt: Date | null;
  startAt: Date;
  endAt: Date;
  isRecurring: boolean;
  unsupportedRule: boolean;
}

export interface CalendarRuleSplit {
  head: string;
  tail: string;
}

const dayMs = 86_400_000;
const farFuture = new Date(Date.UTC(9999, 0, 1));

export class CalendarOccurrences {
  static readonly expandLimit = 500;
  static readonly seriesEndCap = 5_000;

  static instanceIdOf(eventId: string, originalStartAt: Date) {
    return `${eventId}_${originalStartAt.toISOString()}`;
  }
  static parseInstanceId(instanceId: string) {
    const [eventId, iso] = instanceId.split("_");
    const originalStartAt = iso ? new Date(iso) : null;
    return {
      eventId,
      originalStartAt: originalStartAt && !Number.isNaN(originalStartAt.getTime()) ? originalStartAt : null,
    };
  }
  static overlaps(startAt: Date, endAt: Date, from: Date, to: Date) {
    return TimeSpan.overlaps({ startAt, endAt }, { startAt: from, endAt: to }, { pointInclusive: true });
  }
  static isOccurrence(rrule: string, dtStart: Date, timeZone: string, at: Date) {
    const rule = parseRRule(rrule);
    if (!rule) return at.getTime() === dtStart.getTime();
    const window = { from: at, to: new Date(at.getTime() + 1) };
    return expandRecurrence(rule, dtStart, timeZone, window, 1).some((start) => start.getTime() === at.getTime());
  }
  static seriesEndOf(rrule: string | null, startAt: Date, endAt: Date, timeZone: string) {
    const rule = rrule ? parseRRule(rrule) : null;
    if (!rule) return endAt;
    if (rule.count === null && !rule.until) return null;
    const horizon = rule.until ? new Date(rule.until.at.getTime() + 2 * dayMs) : farFuture;
    const cap = Math.min(rule.count ?? CalendarOccurrences.seriesEndCap, CalendarOccurrences.seriesEndCap);
    const starts = expandRecurrence(rule, startAt, timeZone, { from: startAt, to: horizon }, cap + 1);
    const last = starts.at(-1);
    if (!last || starts.length > cap) return null;
    return new Date(last.getTime() + endAt.getTime() - startAt.getTime());
  }
  static splitRule(rrule: string, dtStart: Date, timeZone: string, splitAt: Date): CalendarRuleSplit | null {
    const rule = parseRRule(rrule);
    if (!rule) return null;
    const head = formatRRule({
      ...rule,
      count: null,
      until: { at: new Date(splitAt.getTime() - 1000), isDate: false },
    });
    if (rule.count === null) return { head, tail: formatRRule(rule) };
    const before = expandRecurrence(rule, dtStart, timeZone, { from: dtStart, to: splitAt }, rule.count).length;
    return { head, tail: formatRRule({ ...rule, count: Math.max(rule.count - before, 1) }) };
  }
  static expand<T extends CalendarSeriesLike>(seriesList: T[], exceptions: T[], from: Date, to: Date) {
    const keyOf = (seriesId: string, at: Date | null) => (at ? CalendarOccurrences.instanceIdOf(seriesId, at) : "");
    const exceptionKeys = new Set(
      exceptions.map((exception) => keyOf(exception.recurringEvent ?? "", exception.originalStartAt)),
    );
    const seriesById = new Map(seriesList.map((series) => [series.id, series]));
    const isExcluded = (series: T, at: Date) => series.exDates.some((exDate) => exDate.getTime() === at.getTime());
    const instances: CalendarInstance<T>[] = [];
    for (const series of seriesList) {
      if (series.status === "cancelled") continue;
      const duration = series.endAt.getTime() - series.startAt.getTime();
      const rule = series.rrule ? parseRRule(series.rrule) : null;
      const base = { source: series, seriesId: series.id, exceptionId: null, isRecurring: !!series.rrule };
      if (!rule) {
        if (CalendarOccurrences.overlaps(series.startAt, series.endAt, from, to))
          instances.push({
            ...base,
            instanceId: series.rrule ? keyOf(series.id, series.startAt) : series.id,
            originalStartAt: series.rrule ? series.startAt : null,
            startAt: series.startAt,
            endAt: series.endAt,
            unsupportedRule: !!series.rrule,
          });
        continue;
      }
      const window = { from: new Date(from.getTime() - duration), to };
      for (const startAt of expandRecurrence(
        rule,
        series.startAt,
        series.timeZone,
        window,
        CalendarOccurrences.expandLimit,
      )) {
        const endAt = new Date(startAt.getTime() + duration);
        const instanceId = keyOf(series.id, startAt);
        if (isExcluded(series, startAt) || exceptionKeys.has(instanceId)) continue;
        if (!CalendarOccurrences.overlaps(startAt, endAt, from, to)) continue;
        instances.push({ ...base, instanceId, originalStartAt: startAt, startAt, endAt, unsupportedRule: false });
      }
    }
    for (const exception of exceptions) {
      const series = seriesById.get(exception.recurringEvent ?? "");
      const originalStartAt = exception.originalStartAt;
      if (!series || !originalStartAt || series.status === "cancelled" || exception.status === "cancelled") continue;
      if (isExcluded(series, originalStartAt)) continue;
      if (!CalendarOccurrences.overlaps(exception.startAt, exception.endAt, from, to)) continue;
      instances.push({
        source: exception,
        seriesId: series.id,
        exceptionId: exception.id,
        instanceId: keyOf(series.id, originalStartAt),
        originalStartAt,
        startAt: exception.startAt,
        endAt: exception.endAt,
        isRecurring: true,
        unsupportedRule: false,
      });
    }
    return instances.sort(
      (a, b) => a.startAt.getTime() - b.startAt.getTime() || a.instanceId.localeCompare(b.instanceId),
    );
  }
}
