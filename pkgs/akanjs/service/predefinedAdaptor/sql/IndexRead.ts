import type { SqliteIndexKey } from "./SqliteIndexKey";
import { quoteIdent } from "./values";

/** The one index SQLite reads a table by each time a statement names it, as its plan tells. */
export class IndexRead {
  static readonly #step = /^(?:SCAN|SEARCH) (?:TABLE )?"?([^"\s]+)"?(?:\s|$)/;
  static readonly #search = /^SEARCH .+ USING (?:COVERING )?INDEX (\S+) \((.+)\)$/;
  static readonly #byId = / USING (?:COVERING )?INDEX sqlite_autoindex_\S+ \(id=\?\)$/;
  static readonly #terms = /^[^\s()]+=\?(?: AND [^\s()]+=\?)*(?: AND [^\s()]+[<>]\?)*$/;
  //? Told before a row is read or written: another process dropped the index, or its condition always or never holds.
  //? SQLite 3.51 leaves such a one out of the statement, and then finds nothing in it that allows the index.
  static readonly #refused = /no such index|no query solution/;
  readonly name: string;
  /** The first columns, each held to a value or to several, `removedAt` among them. */
  readonly columns: readonly string[];
  /** The one behind them, which a range of the filter bounds the read by. */
  readonly next: string;
  /** Whether every row is sorted, where the index does not give them in order at least by the first key. */
  readonly isSorted: boolean;

  private constructor(name: string, columns: string[], next: string, isSorted: boolean) {
    this.name = name;
    this.columns = columns;
    this.next = next;
    this.isSorted = isSorted;
  }

  /** Whether SQLite would not read by the index a statement named. */
  static isRefused(error: unknown) {
    return IndexRead.#refused.test(String(error));
  }

  /** Null where the plan reads the table otherwise: whole, by several indexes, or by one of some rows alone. */
  static of(plan: readonly string[], table: string, keys: ReadonlyMap<string, SqliteIndexKey>): IndexRead | null {
    const ofTable = plan.filter((line) => IndexRead.#step.exec(line)?.[1] === table && !IndexRead.#byId.test(line));
    const [step = "", ...others] = new Set(ofTable);
    const [, name = "", terms = ""] = (!others.length && IndexRead.#search.exec(step)) || [];
    const key = keys.get(name);
    if (key?.where !== null || !IndexRead.#terms.test(terms)) return null;
    const held = terms.split("=?").length - 1;
    const isSorted = plan.includes("USE TEMP B-TREE FOR ORDER BY");
    return new IndexRead(name, key.columns.slice(0, held), key.columns[held] ?? "", isSorted);
  }

  /** The columns it looks for a value in, `removedAt` aside. */
  get asked(): string[] {
    return this.columns.filter((column) => column !== quoteIdent("removedAt"));
  }
}
