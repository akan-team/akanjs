import { quoteIdent } from "./values";

/** What an index holds, from the statement `SqliteDialect.createIndex` wrote and SQLite keeps as it was written. */
export class SqliteIndexKey {
  static readonly #descending = / DESC$/;
  readonly columns: string[];
  /** The columns with their directions, as the statement has them. */
  readonly order: string[];
  readonly where: string | null;

  private constructor(order: string[], where: string | null) {
    this.columns = order.map((column) => column.replace(SqliteIndexKey.#descending, ""));
    this.order = order;
    this.where = where;
  }

  static leadsWithRemoval(table: string, definition: string | null) {
    return !!definition?.includes(` ON ${quoteIdent(table)} ("removedAt"`);
  }

  /** What follows the name in the statement that made an index, or all of one a person wrote in words of their own. */
  static writtenOf(table: string, definition: string) {
    return definition.slice(Math.max(definition.indexOf(` ON ${quoteIdent(table)} (`), 0));
  }

  static ofColumns(columns: string[]) {
    return new SqliteIndexKey(columns.map(quoteIdent), null);
  }

  /** Null for an index someone wrote by hand in another form, or whose first column after `removedAt` descends. */
  static of(table: string, definition: string): SqliteIndexKey | null {
    const opening = ` ON ${quoteIdent(table)} (`;
    const found = definition.indexOf(opening);
    if (found < 0) return null;
    const columns = [""];
    let depth = 0;
    let quote = "";
    for (let at = found + opening.length; at < definition.length; at++) {
      const char = definition[at];
      if (quote) quote = char === quote ? "" : quote;
      else if (char === "'" || char === '"') quote = char;
      else if (char === "(") depth++;
      else if (char === ")" && !depth--) {
        const order = columns.map((column) => column.trim());
        const lead = order[0] === quoteIdent("removedAt") ? 2 : 1;
        const isOther = (column: string, idx: number) =>
          /\s(ASC|DESC|COLLATE\s+\S+)$/i.test(idx < lead ? column : column.replace(SqliteIndexKey.#descending, ""));
        if (order.some(isOther)) return null;
        const rest = definition.slice(at + 1);
        return new SqliteIndexKey(order, /^\s+WHERE\s/i.test(rest) ? rest.replace(/^\s+WHERE\s/i, "") : null);
      } else if (char === "," && !depth) {
        columns.push("");
        continue;
      }
      columns[columns.length - 1] += char;
    }
    return null;
  }
}
