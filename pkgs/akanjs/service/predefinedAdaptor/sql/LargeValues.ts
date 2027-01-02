/** The values that a large part of a table's rows have in one field, as a sample of the rows shows them. */
export class LargeValues {
  //? Any value not named has less. Nobody asks for less than 7.5 %, and of 256 rows one of 12.5 % has 16 or more.
  static readonly leastShare = 1 / 16;
  static readonly #sampledAtLeast = 256;
  static readonly #record = / large=(\S+)/;
  static readonly #unknown = "?";
  static readonly #none = "-";
  /** By a hash of the value, or null where too few rows were seen. */
  readonly #shares: ReadonlyMap<string, number> | null;

  private constructor(shares: ReadonlyMap<string, number> | null) {
    this.#shares = shares;
  }

  /** `sampled` is the field of each row that was seen. */
  static ofSample(sampled: unknown[]) {
    if (sampled.length < LargeValues.#sampledAtLeast) return new LargeValues(null);
    const hits = new Map<string, number>();
    for (const value of sampled) {
      const key = LargeValues.#keyOf(value);
      if (key !== null) hits.set(key, (hits.get(key) ?? 0) + 1);
    }
    const shares = [...hits].map(([key, times]) => [key, times / sampled.length] as const);
    return new LargeValues(new Map(shares.filter(([, share]) => share >= LargeValues.leastShare)));
  }

  /** Null where the release that counted the index wrote none. */
  static ofRecord(stat: string) {
    const record = LargeValues.#record.exec(stat)?.[1];
    if (!record) return null;
    if (record === LargeValues.#unknown) return new LargeValues(null);
    const named = record === LargeValues.#none ? [] : record.split(",").map((each) => each.split(":"));
    return new LargeValues(new Map(named.map(([key = "", percent]) => [key, Number(percent) / 100])));
  }

  /** What stands behind the numbers of an index. SQLite skips a word it does not know, and so did every release. */
  get record() {
    const named = [...(this.#shares ?? [])].map(([key, share]) => `${key}:${Math.round(share * 100)}`);
    return `large=${this.#shares ? named.join(",") || LargeValues.#none : LargeValues.#unknown}`;
  }

  /** The part of the rows that have `value`: 0 for a small one, null where that is not known. */
  shareOf(value: unknown): number | null {
    const key = LargeValues.#keyOf(value);
    return key === null || !this.#shares ? null : (this.#shares.get(key) ?? 0);
  }

  //? An app's data stays in its own columns. XXH64 is the same in every version of Bun, as two servers may differ in it.
  static #keyOf(value: unknown) {
    const plain = typeof value === "boolean" ? Number(value) : value;
    if (typeof plain !== "string" && typeof plain !== "number") return null;
    return Bun.hash.xxHash64(String(plain)).toString(36);
  }
}
