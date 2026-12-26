import { ZoneClock } from "./zoneClock";

type Time = [date?: number, hours?: number, minutes?: number, seconds?: number, ms?: number];
interface DateClass extends Pick<DateConstructor, "now" | "parse" | "UTC"> {
  new (at?: Date | number | string): Date;
  new (year: number, month: number, ...time: Time): Date;
}

/** `Date`, whose fields read and are set by the clocks of a zone; plain `Date` where this browser does not know it. */
export const zonedDateOf = (timeZone: string): DateClass => {
  let clock: ZoneClock;
  try {
    clock = new ZoneClock(timeZone);
  } catch {
    return Date;
  }
  const dayMs = 86_400_000;
  const lastMs = 100_000_000 * dayMs;
  //? No place's clocks turn twice within it, so its two ends tell whether they turn in it at all.
  const spanMs = 19 * dayMs;
  const spans = new Map<number, readonly [turnsAt: number, before: number, after: number]>();
  const readOffset = (at: number) => clock.offsetAt(Math.max(-lastMs, Math.min(lastMs, at)));
  const readSpan = (idx: number) => {
    let [low, high] = [idx * spanMs, (idx + 1) * spanMs];
    const [before, after] = [readOffset(low), readOffset(high)];
    while (before !== after && high - low > 1000) {
      const middle = Math.floor((low + high) / 2000) * 1000;
      if (readOffset(middle) === before) low = middle;
      else high = middle;
    }
    return [high, before, after] as const;
  };
  const offsetAt = (at: number) => {
    if (Number.isNaN(at)) return at;
    const idx = Math.floor(at / spanMs);
    const span = spans.get(idx) ?? readSpan(idx);
    spans.set(idx, span);
    return at < span[0] ? span[1] : span[2];
  };
  //? As the language has it: a time the clocks skip is read by the offset before the turn, one they repeat is the first.
  const momentOf = (wall: number) => {
    const [before, after] = [offsetAt(wall - dayMs), offsetAt(wall + dayMs)];
    const isAfter = offsetAt(wall - before) !== before && offsetAt(wall - after) === after;
    return wall - (isAfter ? after : before);
  };
  //? What the date parsers of the browsers read as a zone; a day alone, as `2026-12-26`, is UTC to them. No zone is
  //? more than 14 hours from UTC, so the end of `12-26-2026` is a year.
  const namesZone = /(?:Z|UTC?|GMT|[ECMP][SD]T|[+-](?:0\d|1[0-4]):?\d\d)(?:\s*\(.*\))?$|^\d{4}(?:-\d\d){0,2}$/i;
  const momentOfText = (text: string) => {
    const wall = namesZone.test(text) ? Number.NaN : Date.parse(text + (/\dT\d/i.test(text) ? "Z" : " UTC"));
    return Number.isNaN(wall) ? Date.parse(text) : momentOf(wall);
  };

  class ZonedDate extends Date {
    #at = Number.NaN;
    #wall = new Date(Number.NaN);

    constructor(at?: Date | number | string, month?: number, ...time: Time) {
      if (month !== undefined) super(momentOf(Date.UTC(Number(at), month, ...time)));
      else super(typeof at === "string" ? momentOfText(at) : at === undefined ? Date.now() : at);
    }

    /** The moment as a date whose UTC fields are what the clocks show. */
    static wallOf(date: ZonedDate): Date {
      const at = date.getTime();
      if (at !== date.#at) [date.#at, date.#wall] = [at, new Date(at + offsetAt(at))];
      return date.#wall;
    }

    override getTimezoneOffset(): number {
      return 0 - Math.trunc(offsetAt(this.getTime()) / 60_000);
    }
  }

  const plain = (name: string) => Reflect.get(Date.prototype, name);
  const define = (name: string, method: (date: ZonedDate, args: unknown[]) => unknown) =>
    Object.defineProperty(ZonedDate.prototype, name, {
      configurable: true,
      writable: true,
      value: function (this: ZonedDate, ...args: unknown[]) {
        return method(this, args);
      },
    });
  const fields = ["FullYear", "Month", "Date", "Hours", "Minutes", "Seconds", "Milliseconds"];
  for (const field of [...fields, "Day"]) {
    const read = plain(`getUTC${field}`);
    define(`get${field}`, (date) => read.call(ZonedDate.wallOf(date)));
  }
  for (const field of fields) {
    const write = plain(`setUTC${field}`);
    define(`set${field}`, (date, args) => {
      const wall = new Date(ZonedDate.wallOf(date));
      write.apply(wall, args);
      return date.setTime(momentOf(wall.getTime()));
    });
  }
  for (const name of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]) {
    const write = plain(name);
    define(name, (date, [locales, options]) => {
      const asked = Object(options);
      return write.call(date, locales, { ...asked, timeZone: asked.timeZone ?? timeZone });
    });
  }
  return ZonedDate;
};

//? Marked pure and alone at the top level, so that a page of an app that names no zone holds none of this.
export const AppDate = /* @__PURE__ */ zonedDateOf(process.env.AKAN_PUBLIC_TIME_ZONE ?? "");

const zonedIntlOf = (timeZone: string) => {
  if (AppDate === Date) return Intl;
  return {
    DateTimeFormat: function (locales?: string, options?: Intl.DateTimeFormatOptions) {
      return new Intl.DateTimeFormat(locales, { ...options, timeZone: options?.timeZone ?? timeZone });
    },
  };
};

/** `Intl` with the app's zone where a format names none, which the timezone plugin's `.tz()` and `z` do. */
export const AppIntl = /* @__PURE__ */ zonedIntlOf(process.env.AKAN_PUBLIC_TIME_ZONE ?? "");
