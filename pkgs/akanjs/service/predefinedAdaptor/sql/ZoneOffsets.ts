import { TimeZone } from "akanjs/base";

export class ZoneOffsets {
  static readonly #from = Temporal.Instant.from("1900-01-01T00:00:00Z");
  static readonly #to = Temporal.Instant.from("2100-01-01T00:00:00Z");
  static readonly #known = new Map<string, string>();

  /**
   * SQL for how far a zone's clocks are ahead of UTC at the moment `"at"`, both in milliseconds. A moment outside
   * 1900 to 2100 takes the offset of the nearer end.
   */
  static sqlOf(timeZone: string): string {
    TimeZone.of(timeZone);
    return ZoneOffsets.#known.getOrInsertComputed(timeZone.toLowerCase(), (name) => {
      const spans = [{ since: 0, offset: ZoneOffsets.#offsetOf(ZoneOffsets.#from.toZonedDateTimeISO(name)) }];
      let at = ZoneOffsets.#from.toZonedDateTimeISO(name).getTimeZoneTransition("next");
      while (at && Temporal.Instant.compare(at.toInstant(), ZoneOffsets.#to) < 0) {
        spans.push({ since: at.epochMilliseconds, offset: ZoneOffsets.#offsetOf(at) });
        at = at.getTimeZoneTransition("next");
      }
      return ZoneOffsets.#caseOf(spans);
    });
  }

  static #offsetOf(at: Temporal.ZonedDateTime) {
    return at.offsetNanoseconds / 1_000_000;
  }

  //? Halved at each step: New York changed its clocks 358 times in these years, and a flat CASE tries them in turn.
  static #caseOf(spans: { since: number; offset: number }[]): string {
    const half = spans.length >> 1;
    const middle = spans[half];
    if (!middle) return "0";
    if (!half) return `${middle.offset}`;
    const [before, after] = [spans.slice(0, half), spans.slice(half)];
    return `CASE WHEN "at" < ${middle.since} THEN ${ZoneOffsets.#caseOf(before)} ELSE ${ZoneOffsets.#caseOf(after)} END`;
  }
}
