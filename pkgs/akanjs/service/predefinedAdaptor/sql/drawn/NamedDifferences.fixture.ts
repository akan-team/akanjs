import type { SqlDriverKind } from "../../../../test/conformance";

/**
 * Where the two databases part on purpose, or leave a choice that no document makes. Whatever is not named here is a
 * fault. One more is never drawn: a text in an `Any` field, which Postgres sorts and compares by its locale.
 */
export class NamedDifferences {
  static readonly #shareOfNumber = 1e-13;
  //? A sum near zero is off by as much as the numbers in it were.
  static readonly #leastNumber = 100;

  /** Arithmetic: Postgres counts in decimals and SQLite in doubles, so the last digits of a result are their own. */
  static isSameNumber(one: number, other: number) {
    const size = Math.max(Math.abs(one), Math.abs(other), NamedDifferences.#leastNumber);
    return one === other || Math.abs(one - other) <= NamedDifferences.#shareOfNumber * size;
  }

  /** Transactions: a refused write ends one on Postgres, where SQLite goes on until the body is through. */
  static endsTransaction(kind: SqlDriverKind) {
    return kind === "postgres";
  }

  /**
   * Unique values: both databases look at each row as it is written, not at the end of the statement. Numbers that all
   * move by one are refused where a row takes the value of one that has yet to move, and which goes first is not said.
   */
  static mayMeet(before: string[], after: string[]) {
    return after.some((key, idx) => before.includes(key) && before.indexOf(key) !== idx);
  }

  /** Purges: which rows go where more match than `limit` is not said, only how many and that each of them matches. */
  static takenBy<Row extends { id: string }>(
    limit: number | undefined,
    matches: Row[],
    isGone: (id: string) => boolean,
  ) {
    return limit && limit < matches.length ? matches.filter(({ id }) => isGone(id)) : matches;
  }
}
