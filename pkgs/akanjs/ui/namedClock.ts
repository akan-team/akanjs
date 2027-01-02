import { type Dayjs, dayjs } from "akanjs/base";
import { zonedDateOf } from "../base/zonedDate";
import { warnUnknownZone } from "./unknownZone";

type Clock = ReturnType<typeof zonedDateOf>;
type Compared = Parameters<Dayjs["isSame"]>;
//? dayjs hands `$x` on from a date to each one made of it; `$u` and `$offset` are of its `utc` plugin.
interface DateParts {
  $d: Date;
  $x: { clock?: Clock };
  $u?: boolean;
  $offset?: number;
  init: () => void;
  parse: (config: { date?: unknown; x?: DateParts["$x"] }) => void;
}

const clocks = new Map<string, Clock>();

/** The clocks of a zone a component is given, as a `Date`; null where it is given none, or one this machine does not know. */
export const clockOf = (timeZone: string | null | undefined): Clock | null => {
  if (!timeZone) return null;
  const clock = clocks.get(timeZone) ?? zonedDateOf(timeZone);
  if (clock === Date) {
    warnUnknownZone(timeZone);
    return null;
  }
  clocks.set(timeZone, clock);
  return clock;
};

const partsOf = (date: Dayjs) => date as Dayjs & DateParts;
//? Only a date of dayjs holds one, so a text, a number or nothing at all is asked too, and made into no date for it.
const clockIn = (date: unknown) => (date as Partial<DateParts> | null | undefined)?.$x?.clock;
const isOfVisitor = (date: Dayjs) => (partsOf(date).$u ?? partsOf(date).$offset) === undefined;

//? `extend` knows a plugin by its function, of which another bundle's copy of this module has one of its own.
const kept = Symbol.for("akanjs.ui.namedClock");

//? A plugin and no class of its own: dayjs makes every new date of the one class it has.
const keepClocks = (_: unknown, { prototype }: { prototype: Dayjs }) => {
  if (Object.hasOwn(prototype, kept)) return;
  Object.defineProperty(prototype, kept, { value: true });
  const methods = partsOf(prototype);
  const { parse, toDate } = methods;
  methods.parse = function (this: DateParts, config) {
    parse.call(this, config);
    const clock = config.x?.clock;
    if (!clock) return;
    const { date } = config;
    //? dayjs writes the first and the last day of a month, a year and a week as a `Date` of the machine.
    const isDay = date instanceof Date && date.constructor !== clock;
    this.$d = isDay ? new clock(date.getFullYear(), date.getMonth(), date.getDate()) : new clock(this.$d);
    this.init();
  };
  //? dayjs hands `toDate` a word for its `utc` plugin.
  methods.toDate = function (this: Dayjs, ...word: []) {
    const clock = clockIn(this);
    return clock ? new clock(this.valueOf()) : toDate.apply(this, word);
  };
  for (const name of ["isSame", "isBefore", "isAfter", "diff"] as const) {
    const compare = methods[name] as (...args: Compared) => unknown;
    Object.assign(methods, {
      [name](this: Dayjs, other: Compared[0], ...rest: [Compared[1]]) {
        const clock = clockIn(this) ?? (isOfVisitor(this) ? clockIn(other) : undefined);
        return clock
          ? compare.call(readBy(clock, this), readBy(clock, dayjs(other)), ...rest)
          : compare.call(this, other, ...rest);
      },
    });
  }
};

/** The same moment, read, moved and compared by `clock`. */
export const readBy = (clock: Clock | null, date: Dayjs): Dayjs => {
  if (!clock || clockIn(date) === clock) return date;
  dayjs.extend(keepClocks as Parameters<typeof dayjs.extend>[0]);
  return dayjs(date.valueOf(), { locale: date.locale(), x: { clock } } as Parameters<typeof dayjs>[1]);
};
