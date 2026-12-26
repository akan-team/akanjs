/** The clocks of one time zone, as `Intl` knows them. */
export class ZoneClock {
  readonly #clock: Intl.DateTimeFormat;

  constructor(timeZone: string) {
    this.#clock = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  }

  /** How far they are ahead of UTC at a moment, both in milliseconds. */
  offsetAt(at: number): number {
    const [day = 0, hour = 0, minute = 0, second = 0] = (this.#clock.format(at).match(/\d+/g) ?? []).map(Number);
    const utc = new Date(at);
    const days = day - utc.getUTCDate();
    //? No clock is a whole day from UTC, so days further apart than one lie across the turn of a month.
    const daysAhead = Math.abs(days) > 1 ? -Math.sign(days) : days;
    const minutes = (daysAhead * 24 + hour - utc.getUTCHours()) * 60 + minute - utc.getUTCMinutes();
    return (minutes * 60 + second - utc.getUTCSeconds()) * 1000;
  }
}
