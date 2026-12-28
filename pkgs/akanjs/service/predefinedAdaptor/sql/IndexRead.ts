import type { SqliteIndexKey } from "./SqliteIndexKey";
import { quoteIdent } from "./values";

/** The one index SQLite reads a table by each time a statement names it, as its plan tells. */
export class IndexRead {
  static readonly #step = /^(?:SCAN|SEARCH) (?:TABLE )?"?([^"\s]+)"?(?:\s|$)/;
  static readonly #search = /^SEARCH .+ USING (?:COVERING )?INDEX (\S+) \((.+)\)$/;
  static readonly #byId = / USING (?:COVERING )?INDEX sqlite_autoindex_\S+ \(id=\?\)$/;
  static readonly #terms = /^[^\s()]+=\?(?: AND [^\s()]+=\?)*(?: AND [^\s()]+[<>]\?)*$/;
  readonly name: string;
  /** The first columns, each held to a value or to several, `removedAt` among them. */
  readonly columns: readonly string[];
  /** Whether every row is sorted, where the index does not give them in order at least by the first key. */
  readonly isSorted: boolean;

  private constructor(name: string, columns: string[], isSorted: boolean) {
    this.name = name;
    this.columns = columns;
    this.isSorted = isSorted;
  }

  /** Null where the plan reads the table otherwise: whole, by several indexes, or by one of some rows alone. */
  static of(plan: readonly string[], table: string, keys: ReadonlyMap<string, SqliteIndexKey>): IndexRead | null {
    const ofTable = plan.filter((line) => IndexRead.#step.exec(line)?.[1] === table && !IndexRead.#byId.test(line));
    const [step = "", ...others] = new Set(ofTable);
    const [, name = "", terms = ""] = (!others.length && IndexRead.#search.exec(step)) || [];
    const key = keys.get(name);
    if (key?.where !== null || !IndexRead.#terms.test(terms)) return null;
    const held = terms.split("=?").length - 1;
    return new IndexRead(name, key.columns.slice(0, held), plan.includes("USE TEMP B-TREE FOR ORDER BY"));
  }

  /** The columns it looks for a value in, `removedAt` aside. */
  get asked(): string[] {
    return this.columns.filter((column) => column !== quoteIdent("removedAt"));
  }
}
