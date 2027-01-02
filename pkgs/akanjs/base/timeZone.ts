import { type Dayjs, dayjs } from "./primitiveRegistry";
import { TimeZoneError } from "./timeZoneError";
import { ZoneClock } from "./zoneClock";

/** Calendar days as a place's own clocks cut them. */
export class TimeZone {
  static #known: Map<string, TimeZone> | undefined;
  readonly #clock: ZoneClock;

  /** `name` is an IANA name, as `"Asia/Seoul"`. */
  static of(name: string): TimeZone {
    //? `Intl` answers a missing name with the machine's own zone, so it is given the word instead.
    const asked = `${name}`;
    //? Names count in any case, so the ones a caller passes on cannot fill this map.
    const key = asked.toLowerCase();
    TimeZone.#known ??= new Map();
    const known = TimeZone.#known.get(key);
    if (known) return known;
    const zone = new TimeZone(asked);
    TimeZone.#known.set(key, zone);
    return zone;
  }

  private constructor(name: string) {
    try {
      this.#clock = new ZoneClock(name);
    } catch (cause) {
      throw new TimeZoneError("unknownTimeZone", `"${name}" is not a time zone: name one as "Asia/Seoul"`, { cause });
    }
  }

  /** The day a moment falls on there, as `"2026-03-08"`. */
  dayOf(at: Dayjs | Date): string {
    return this.#wallOf(at).toISOString().split("T")[0] ?? "";
  }

  /**
   * The moment the clocks there show `time` (`"09:00"`, `"09:00:30"`) on the day a text names or a moment falls on. A
   * time they skip, as 02:30 when summer time begins, moves on by the gap; of one they show twice it is the first.
   */
  at(day: Dayjs | Date | string, time: string): Dayjs {
    const midnight = typeof day === "string" ? TimeZone.#written("day", day).getTime() : Date.parse(this.dayOf(day));
    const [, hour, minute, second = 0] = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(time) ?? [];
    if (!hour) throw new TimeZoneError("invalidTime", `"${time}" is no time of a day: write one as "09:00"`);
    const seconds = (Number(hour) * 60 + Number(minute)) * 60 + Number(second);
    return dayjs(this.#clock.momentOf(midnight + seconds * 1000));
  }

  /**
   * The day, week, month or year there that holds a moment, or that a text names (`"2026"`, `"2026-03"`,
   * `"2026-03-08"`). `to` is the first moment after it; a week starts on Monday.
   */
  range(unit: "day" | "week" | "month" | "year", at: Dayjs | Date | string): { from: Dayjs; to: Dayjs } {
    const wall = typeof at === "string" ? TimeZone.#written(unit, at) : this.#wallOf(at);
    const [year, month, day] = [wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate()];
    const start = (nth: 0 | 1) => {
      if (unit === "year") return this.#startOf(Date.UTC(year + nth, 0));
      if (unit === "month") return this.#startOf(Date.UTC(year, month + nth));
      if (unit === "day") return this.#startOf(Date.UTC(year, month, day + nth));
      return this.#startOf(Date.UTC(year, month, day - ((wall.getUTCDay() + 6) % 7) + nth * 7));
    };
    return { from: start(0), to: start(1) };
  }

  static #written(unit: string, text: string): Date {
    const [, year, month, day] = /^(\d{4})(?:-(\d\d)(?:-(\d\d))?)?$/.exec(text) ?? [];
    const isWhole = unit === "year" ? year : unit === "month" ? month : day;
    const date = new Date(Date.UTC(Number(year), Number(month ?? 1) - 1, Number(day ?? 1)));
    if (isWhole && date.toISOString().startsWith(text)) return date;
    throw new TimeZoneError(
      "invalidDate",
      `"${text}" names no ${unit}: write one as "2026-03-08", a month as "2026-03"`,
    );
  }

  /** The moment as a date whose UTC fields are what the clocks there show. */
  #wallOf(at: Dayjs | Date): Date {
    const moment = at.valueOf();
    if (Number.isNaN(moment)) throw new TimeZoneError("invalidDate", "an invalid date falls on no day");
    return new Date(moment + this.#clock.offsetAt(moment));
  }

  /** The first moment of the day whose midnight, read as UTC, is `midnight`. */
  #startOf(midnight: number): Dayjs {
    const dayMs = 86_400_000;
    const offsets = [this.#clock.offsetAt(midnight - dayMs), this.#clock.offsetAt(midnight + dayMs)];
    //? The larger offset first: where the clocks go back over midnight it comes twice, and the day starts at the first.
    for (const offset of offsets.sort((a, b) => b - a))
      if (this.#clock.offsetAt(midnight - offset) === offset) return dayjs(midnight - offset);
    let [before, from] = [midnight - dayMs, midnight + dayMs];
    while (from - before > 1) {
      const middle = Math.floor((before + from) / 2);
      if (middle + this.#clock.offsetAt(middle) < midnight) before = middle;
      else from = middle;
    }
    return dayjs(from);
  }
}
