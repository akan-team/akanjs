import { formatRRule, parseRRule, type RRule } from "./recurrence";

export type IcsStatus = "confirmed" | "tentative" | "cancelled";

export interface IcsRecurrenceId {
  originalStartAt: Date;
  allDay: boolean;
  timeZone: string;
}

export interface IcsEvent {
  uid: string;
  sequence: number;
  stampAt: Date;
  summary: string;
  description: string;
  location: string;
  status: IcsStatus;
  isPrivate: boolean;
  isTransparent: boolean;
  allDay: boolean;
  startAt: Date;
  endAt: Date;
  timeZone: string;
  rrule: string | null;
  exDates: Date[];
  recurrenceId: IcsRecurrenceId | null;
}

export interface IcsCalendarInput {
  name: string;
  events: IcsEvent[];
  now: Date;
}

interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const dayMs = 86_400_000;
const weekMs = 7 * dayMs;
const maxZoneYears = 40;
const futureZoneYears = 5;
const pad = (value: number, width = 2) => String(Math.abs(value)).padStart(width, "0");
const statusOf: { [status in IcsStatus]: string } = {
  confirmed: "CONFIRMED",
  tentative: "TENTATIVE",
  cancelled: "CANCELLED",
};
const utf8SizeOf = (char: string) => {
  const code = char.codePointAt(0) ?? 0;
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
};
const isAllowedChar = (char: string) => {
  const code = char.codePointAt(0) ?? 0;
  return code === 0x09 || code === 0x0a || (code >= 0x20 && code !== 0x7f);
};

//? Zone strings come from stored events, so a cache keyed by them is capped or any member could grow it for good.
const maxCachedZones = 512;
const cacheIn = <Value>(cache: Map<string, Value>, key: string, value: Value) => {
  const oldest = cache.size >= maxCachedZones ? cache.keys().next() : null;
  if (oldest && !oldest.done) cache.delete(oldest.value);
  cache.set(key, value);
  return value;
};
const zoneNamePattern = /^[A-Za-z][\w+\-/]{0,63}$/;

const formatters = new Map<string, Intl.DateTimeFormat | null>();
const formatterOf = (timeZone: string) => {
  if (formatters.has(timeZone)) return formatters.get(timeZone) ?? null;
  let formatter: Intl.DateTimeFormat | null = null;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  } catch {
    formatter = null;
  }
  return cacheIn(formatters, timeZone, formatter);
};
const timeZoneBlocks = new Map<string, string[]>();

export class IcsCalendar {
  static readonly prodId = "-//Akan.js//Calendar Feed//EN";
  static readonly refreshInterval = "PT1H";

  static write({ name, events, now }: IcsCalendarInput) {
    const zones = IcsCalendar.#zonesOf(events, now);
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      `PRODID:${IcsCalendar.prodId}`,
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      `X-WR-CALNAME:${IcsCalendar.escapeText(name)}`,
      `REFRESH-INTERVAL;VALUE=DURATION:${IcsCalendar.refreshInterval}`,
      `X-PUBLISHED-TTL:${IcsCalendar.refreshInterval}`,
      ...[...zones.entries()].flatMap(([timeZone, years]) => IcsCalendar.timeZoneLines(timeZone, years.from, years.to)),
      ...events.flatMap((event) => IcsCalendar.eventLines(event)),
      "END:VCALENDAR",
    ];
    // RFC 5545 3.1: every content line, the last included, ends in CRLF.
    return `${lines.map(IcsCalendar.foldLine).join("\r\n")}\r\n`;
  }

  static eventLines(event: IcsEvent) {
    const rule = event.rrule && !event.recurrenceId ? parseRRule(event.rrule) : null;
    const exDates = rule ? [...new Set(event.exDates.map((exDate) => exDate.getTime()))].sort((a, b) => a - b) : [];
    const { recurrenceId } = event;
    return [
      "BEGIN:VEVENT",
      `UID:${IcsCalendar.escapeText(event.uid)}`,
      `DTSTAMP:${IcsCalendar.utcOf(event.stampAt)}`,
      `SEQUENCE:${event.sequence}`,
      recurrenceId &&
        `RECURRENCE-ID${IcsCalendar.timePropertyOf(recurrenceId.originalStartAt, recurrenceId.allDay, recurrenceId.timeZone)}`,
      `DTSTART${IcsCalendar.timePropertyOf(event.startAt, event.allDay, event.timeZone)}`,
      `DTEND${IcsCalendar.timePropertyOf(event.endAt, event.allDay, event.timeZone)}`,
      rule && `RRULE:${IcsCalendar.ruleOf(rule, event.allDay, event.timeZone)}`,
      exDates.length &&
        `EXDATE${IcsCalendar.timePropertyOf(
          exDates.map((ms) => new Date(ms)),
          event.allDay,
          event.timeZone,
        )}`,
      `SUMMARY:${IcsCalendar.escapeText(event.summary)}`,
      event.location && `LOCATION:${IcsCalendar.escapeText(event.location)}`,
      event.description && `DESCRIPTION:${IcsCalendar.escapeText(event.description)}`,
      `STATUS:${statusOf[event.status]}`,
      event.isPrivate && "CLASS:PRIVATE",
      `TRANSP:${event.isTransparent ? "TRANSPARENT" : "OPAQUE"}`,
      "END:VEVENT",
    ].filter((line): line is string => !!line);
  }

  // RFC 5545 3.3.11: backslash, semicolon and comma are escaped and a line break is written as \n.
  static escapeText(text: string) {
    return [...text.replace(/\r\n?/g, "\n")]
      .filter(isAllowedChar)
      .join("")
      .replace(/[\\;,]/g, (char) => `\\${char}`)
      .replace(/\n/g, "\\n");
  }

  // RFC 5545 3.1: at most 75 octets a line, continued after CRLF + one space; a multi-octet character is never split.
  static foldLine(line: string) {
    const parts: string[] = [];
    let current = "";
    let size = 0;
    for (const char of line) {
      const charSize = utf8SizeOf(char);
      if (size + charSize > (parts.length ? 74 : 75)) {
        parts.push(current);
        current = "";
        size = 0;
      }
      current += char;
      size += charSize;
    }
    parts.push(current);
    return parts.join("\r\n ");
  }

  static utcOf(at: Date) {
    return `${IcsCalendar.#dateText(IcsCalendar.#utcParts(at))}T${IcsCalendar.#timeText(IcsCalendar.#utcParts(at))}Z`;
  }

  static dateOf(at: Date, timeZone: string) {
    return IcsCalendar.#dateText(IcsCalendar.wallOf(at, timeZone));
  }

  static localOf(at: Date, timeZone: string) {
    const wall = IcsCalendar.wallOf(at, timeZone);
    return `${IcsCalendar.#dateText(wall)}T${IcsCalendar.#timeText(wall)}`;
  }

  static timePropertyOf(at: Date | Date[], allDay: boolean, timeZone: string) {
    const dates = Array.isArray(at) ? at : [at];
    if (allDay) return `;VALUE=DATE:${dates.map((date) => IcsCalendar.dateOf(date, timeZone)).join(",")}`;
    const zone = IcsCalendar.zoneOf(timeZone);
    return `;TZID=${zone}:${dates.map((date) => IcsCalendar.localOf(date, zone)).join(",")}`;
  }

  //? A TZID is written raw into the feed, so anything but a zone name Intl knows is written as UTC, never as given.
  static zoneOf(timeZone: string) {
    return zoneNamePattern.test(timeZone) && formatterOf(timeZone) ? timeZone : "UTC";
  }

  // RFC 5545 3.3.10: UNTIL is a DATE beside a DATE start and a UTC DATE-TIME beside a TZID start.
  static ruleOf(rule: RRule, allDay: boolean, timeZone: string) {
    const until = rule.until;
    if (!until || until.isDate === allDay) return formatRRule(rule);
    if (allDay) {
      const wall = IcsCalendar.wallOf(until.at, timeZone);
      return formatRRule({
        ...rule,
        until: { at: new Date(Date.UTC(wall.year, wall.month - 1, wall.day)), isDate: true },
      });
    }
    const nextDayStart = IcsCalendar.instantOfWall(until.at.getTime() + dayMs, timeZone);
    return formatRRule({ ...rule, until: { at: new Date(nextDayStart - 1000), isDate: false } });
  }

  static wallOf(at: Date, timeZone: string): WallParts {
    return IcsCalendar.#utcParts(new Date(at.getTime() + IcsCalendar.offsetAt(at.getTime(), timeZone)));
  }

  static offsetAt(ms: number, timeZone: string) {
    const formatter = formatterOf(timeZone) ?? formatterOf("UTC");
    if (!formatter) return 0;
    const parts = formatter.formatToParts(new Date(ms));
    const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((item) => item.type === type)?.value);
    const wall = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
    return wall - (ms - (((ms % 1000) + 1000) % 1000));
  }

  static instantOfWall(wallMs: number, timeZone: string) {
    const guess = wallMs - IcsCalendar.offsetAt(wallMs, timeZone);
    return wallMs - IcsCalendar.offsetAt(guess, timeZone);
  }

  static timeZoneLines(timeZone: string, fromYear: number, toYear: number) {
    const zone = IcsCalendar.zoneOf(timeZone);
    const key = `${zone} ${fromYear} ${toYear}`;
    const block =
      timeZoneBlocks.get(key) ?? cacheIn(timeZoneBlocks, key, IcsCalendar.#zoneBlockOf(zone, fromYear, toYear));
    return [...block];
  }

  static #zoneBlockOf(timeZone: string, fromYear: number, toYear: number) {
    const start = Date.UTC(fromYear, 0, 1);
    const end = Date.UTC(toYear + 1, 0, 1);
    const observance = (at: number, offsetFrom: number, offsetTo: number) => {
      const year = new Date(at).getUTCFullYear();
      const standard = Math.min(
        IcsCalendar.offsetAt(Date.UTC(year, 0, 1), timeZone),
        IcsCalendar.offsetAt(Date.UTC(year, 6, 1), timeZone),
      );
      const kind = offsetTo > standard ? "DAYLIGHT" : "STANDARD";
      const wall = IcsCalendar.#utcParts(new Date(at + offsetFrom));
      return [
        `BEGIN:${kind}`,
        `DTSTART:${IcsCalendar.#dateText(wall)}T${IcsCalendar.#timeText(wall)}`,
        `TZOFFSETFROM:${IcsCalendar.offsetText(offsetFrom)}`,
        `TZOFFSETTO:${IcsCalendar.offsetText(offsetTo)}`,
        `END:${kind}`,
      ];
    };
    const firstOffset = IcsCalendar.offsetAt(start, timeZone);
    const lines = observance(start, firstOffset, firstOffset);
    let previous = firstOffset;
    for (let at = start + weekMs; at < end + weekMs; at += weekMs) {
      const offset = IcsCalendar.offsetAt(at, timeZone);
      if (offset === previous) continue;
      const shift = IcsCalendar.#transitionIn(at - weekMs, at, timeZone);
      lines.push(...observance(shift, previous, offset));
      previous = offset;
    }
    return ["BEGIN:VTIMEZONE", `TZID:${timeZone}`, ...lines, "END:VTIMEZONE"];
  }

  static offsetText(offsetMs: number) {
    const seconds = Math.round(Math.abs(offsetMs) / 1000);
    const [hours, minutes, rest] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60];
    return `${offsetMs < 0 ? "-" : "+"}${pad(hours)}${pad(minutes)}${rest ? pad(rest) : ""}`;
  }

  static #transitionIn(before: number, after: number, timeZone: string) {
    const offset = IcsCalendar.offsetAt(before, timeZone);
    let [low, high] = [before, after];
    while (high - low > 1000) {
      const mid = Math.floor((low + high) / 2000) * 1000;
      if (mid <= low || mid >= high) break;
      if (IcsCalendar.offsetAt(mid, timeZone) === offset) low = mid;
      else high = mid;
    }
    return high;
  }

  static #zonesOf(events: IcsEvent[], now: Date) {
    const zones = new Map<string, { from: number; to: number }>();
    const nowYear = now.getUTCFullYear();
    const add = (timeZone: string, at: Date) => {
      const year = at.getUTCFullYear() - 1;
      const known = zones.get(timeZone);
      const from = Math.min(known?.from ?? year, year);
      const to = Math.max(known?.to ?? nowYear + futureZoneYears, year + 2);
      zones.set(timeZone, { from: Math.max(from, to - maxZoneYears), to });
    };
    for (const event of events) {
      if (!event.allDay) add(IcsCalendar.zoneOf(event.timeZone), event.startAt);
      if (event.recurrenceId && !event.recurrenceId.allDay)
        add(IcsCalendar.zoneOf(event.recurrenceId.timeZone), event.recurrenceId.originalStartAt);
    }
    return zones;
  }

  static #utcParts(at: Date): WallParts {
    return {
      year: at.getUTCFullYear(),
      month: at.getUTCMonth() + 1,
      day: at.getUTCDate(),
      hour: at.getUTCHours(),
      minute: at.getUTCMinutes(),
      second: at.getUTCSeconds(),
    };
  }

  static #dateText({ year, month, day }: WallParts) {
    return `${pad(year, 4)}${pad(month)}${pad(day)}`;
  }

  static #timeText({ hour, minute, second }: WallParts) {
    return `${pad(hour)}${pad(minute)}${pad(second)}`;
  }
}
