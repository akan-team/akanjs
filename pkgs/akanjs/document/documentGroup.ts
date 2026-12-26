import type { Dayjs } from "akanjs/base";

type KeysHolding<Raw, Value> = {
  [K in keyof Raw]-?: NonNullable<Raw[K]> extends Value ? K : never;
}[keyof Raw] &
  string;

/** A field a group is made by: one text, number, boolean or relation, which a date is grouped into days for. */
export type GroupKey<Raw> = KeysHolding<Raw, string | number | boolean>;
export type GroupNumberKey<Raw> = KeysHolding<Raw, number>;
export type GroupDateKey<Raw> = KeysHolding<Raw, Dayjs>;

export interface GroupDay<Raw = any> {
  of: GroupDateKey<Raw>;
  /**
   * The zone whose midnights cut the days, by IANA name: `"Europe/Paris"`. With neither this nor `utcOffset`, the
   * app's `i18n.timeZone`, or UTC for an app that names none.
   */
  timeZone?: string;
  /** Minutes the calendar is ahead of UTC all year, instead of a zone: 540 in Seoul. */
  utcOffset?: number;
}

/** What `group` answers for each group of the matching rows; `by` or `day` names the groups. */
export interface GroupOptions<Raw = any> {
  by?: readonly GroupKey<Raw>[];
  day?: GroupDay<Raw>;
  sum?: readonly GroupNumberKey<Raw>[];
  min?: readonly (GroupNumberKey<Raw> | GroupDateKey<Raw>)[];
  max?: readonly (GroupNumberKey<Raw> | GroupDateKey<Raw>)[];
}

type NamedIn<Options, Part extends keyof GroupOptions> = Options extends { [K in Part]: readonly (infer Key)[] }
  ? Key
  : never;

type HeldBy<Raw, Keys> = { [K in Keys & keyof Raw]: NonNullable<Raw[K]> | null };

export type DocumentGroup<Raw, Options extends GroupOptions<Raw>> = {
  key: HeldBy<Raw, NamedIn<Options, "by">>;
  count: number;
  sum: { [K in NamedIn<Options, "sum"> & string]: number };
  min: HeldBy<Raw, NamedIn<Options, "min">>;
  max: HeldBy<Raw, NamedIn<Options, "max">>;
} & (Options extends { day: object } ? { day: string | null } : unknown);

export interface LatestPerOptions<Raw = any> {
  by: GroupKey<Raw>;
  /** The date the latest row has the greatest of; `createdAt` when left out. */
  at?: GroupDateKey<Raw>;
}
