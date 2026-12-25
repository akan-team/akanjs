import { quoteIdent } from "./values";

/** What an index holds, from the statement `SqliteDialect.createIndex` wrote and SQLite keeps as it was written. */
export class SqliteIndexKey {
  readonly columns: string[];
  readonly where: string | null;

  private constructor(columns: string[], where: string | null) {
    this.columns = columns;
    this.where = where;
  }

  static leadsWithRemoval(table: string, definition: string | null) {
    return !!definition?.includes(` ON ${quoteIdent(table)} ("removedAt"`);
  }

  static ofColumns(columns: string[]) {
    return new SqliteIndexKey(columns.map(quoteIdent), null);
  }

  /** Null for an index someone wrote by hand in another form, or in another order than the ascending one. */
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
        if (columns.some((column) => /\s(ASC|DESC|COLLATE\s+\S+)\s*$/i.test(column))) return null;
        const rest = definition.slice(at + 1);
        return new SqliteIndexKey(
          columns.map((column) => column.trim()),
          /^\s+WHERE\s/i.test(rest) ? rest.replace(/^\s+WHERE\s/i, "") : null,
        );
      } else if (char === "," && !depth) {
        columns.push("");
        continue;
      }
      columns[columns.length - 1] += char;
    }
    return null;
  }
}
