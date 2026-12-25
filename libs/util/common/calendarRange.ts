export type CalendarView = "list" | "day" | "3day" | "week" | "month";

export interface CalendarWindow {
  from: Date;
  to: Date;
}

const dayMs = 86_400_000;
const pad = (value: number) => String(value).padStart(2, "0");

export class CalendarRange {
  static readonly views = ["list", "day", "3day", "week", "month"] as const;
  // Asia/Seoul has kept UTC+9 without daylight saving since 1988, so a fixed offset is its wall clock.
  static readonly offsetMs = 9 * 3_600_000;

  static readonly #lengthOf: { [view in CalendarView]: number } = { list: 28, day: 1, "3day": 3, week: 7, month: 42 };

  static isDayKey(text: string | null | undefined): text is string {
    if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    return CalendarRange.dayKeyOf(CalendarRange.startOf(text)) === text;
  }
  static viewOf(text: string | null | undefined): CalendarView {
    return CalendarRange.views.find((view) => view === text) ?? "month";
  }
  static dayKeyOf(at: Date | number) {
    const wall = new Date(new Date(at).getTime() + CalendarRange.offsetMs);
    return `${wall.getUTCFullYear()}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}`;
  }
  static startOf(dayKey: string) {
    const [year, month, date] = dayKey.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, date) - CalendarRange.offsetMs);
  }
  static shift(dayKey: string, days: number) {
    return CalendarRange.dayKeyOf(CalendarRange.startOf(dayKey).getTime() + days * dayMs);
  }
  static weekdayOf(dayKey: string) {
    return new Date(CalendarRange.startOf(dayKey).getTime() + CalendarRange.offsetMs).getUTCDay();
  }
  static weekStartOf(dayKey: string) {
    return CalendarRange.shift(dayKey, -((CalendarRange.weekdayOf(dayKey) + 6) % 7));
  }
  static monthStartOf(dayKey: string) {
    return `${dayKey.slice(0, 8)}01`;
  }
  static isSameMonth(dayKey: string, other: string) {
    return dayKey.slice(0, 7) === other.slice(0, 7);
  }
  static daysOf(view: CalendarView, dayKey: string) {
    const first =
      view === "week"
        ? CalendarRange.weekStartOf(dayKey)
        : view === "month"
          ? CalendarRange.weekStartOf(CalendarRange.monthStartOf(dayKey))
          : dayKey;
    return Array.from({ length: CalendarRange.#lengthOf[view] }, (_, idx) => CalendarRange.shift(first, idx));
  }
  static weeksOf(days: string[], monthKey: string) {
    return Array.from({ length: Math.ceil(days.length / 7) }, (_, idx) => days.slice(idx * 7, idx * 7 + 7)).filter(
      (week) => week.some((day) => CalendarRange.isSameMonth(day, monthKey)),
    );
  }
  static sixWeeksOf(monthKey: string) {
    const days = CalendarRange.daysOf("month", monthKey);
    return Array.from({ length: 6 }, (_, idx) => days.slice(idx * 7, idx * 7 + 7));
  }
  static monthKeyOf(text: string | null | undefined) {
    const first = `${text}-01`;
    return text && /^\d{4}-\d{2}$/.test(text) && CalendarRange.isDayKey(first) ? first : null;
  }
  static windowOf(view: CalendarView, dayKey: string): CalendarWindow {
    const days = CalendarRange.daysOf(view, dayKey);
    return {
      from: CalendarRange.startOf(days[0]),
      to: CalendarRange.startOf(CalendarRange.shift(days.at(-1) ?? dayKey, 1)),
    };
  }
  static windowAround(view: CalendarView, dayKey: string): CalendarWindow {
    return {
      from: CalendarRange.windowOf(view, CalendarRange.step(view, dayKey, -1)).from,
      to: CalendarRange.windowOf(view, CalendarRange.step(view, dayKey, 1)).to,
    };
  }
  static piecesOf({ from, to }: CalendarWindow, maxDays: number): CalendarWindow[] {
    const span = maxDays * dayMs;
    return Array.from({ length: Math.ceil((to.getTime() - from.getTime()) / span) }, (_, idx) => ({
      from: new Date(from.getTime() + idx * span),
      to: new Date(Math.min(from.getTime() + (idx + 1) * span, to.getTime())),
    }));
  }
  static step(view: CalendarView, dayKey: string, direction: 1 | -1) {
    if (view !== "month") return CalendarRange.shift(dayKey, CalendarRange.#lengthOf[view] * direction);
    const [year, month] = dayKey.split("-").map(Number);
    const shifted = new Date(Date.UTC(year, month - 1 + direction, 1));
    return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-01`;
  }
  static minuteOfDay(at: Date) {
    return Math.floor((at.getTime() + CalendarRange.offsetMs) / 60_000) % 1440;
  }
  static timeLabelOf(at: Date) {
    const minute = CalendarRange.minuteOfDay(at);
    return `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
  }
  static atOf(dayKey: string, timeLabel: string) {
    const [hour = 0, minute = 0] = timeLabel.split(":").map(Number);
    return new Date(CalendarRange.startOf(dayKey).getTime() + (hour * 60 + minute) * 60_000);
  }
  static isTimeZone(timeZone: string) {
    return CalendarRange.#formatterOf(timeZone) !== null;
  }
  static zoneDayStartOf(at: Date, timeZone: string, addDays = 0) {
    const formatter = CalendarRange.#formatterOf(timeZone) ?? CalendarRange.#formatterOf("UTC");
    if (!formatter) return at;
    const offsetAt = (ms: number) => {
      const parts = formatter.formatToParts(new Date(ms));
      const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((item) => item.type === type)?.value);
      const wall = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
      return wall - (ms - (((ms % 1000) + 1000) % 1000));
    };
    const day = Math.floor((at.getTime() + offsetAt(at.getTime())) / dayMs) + addDays;
    const guess = day * dayMs - offsetAt(day * dayMs);
    return new Date(day * dayMs - offsetAt(guess));
  }
  static #formatterOf(timeZone: string) {
    try {
      return new Intl.DateTimeFormat("en-US", {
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
      return null;
    }
  }
}
