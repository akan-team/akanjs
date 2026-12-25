import {
  baseDocumentColumns,
  type DocumentQuery,
  documentQueryHelper,
  type DocumentScopeOptions,
} from "akanjs/document";
import { DocumentStoreError } from "../../documentStoreError";
import type { FoundMatches } from "./members/MemberReads";
import type { QueryCompiler } from "./QueryCompiler";
import { QueryScope } from "./QueryScope";
import type { AggregateSql, SqlDialect } from "./types";
import { quoteIdent } from "./values";

/** One field of an insight: a count, or the sum of `sum`, over the rows `condition` also matches. */
export interface AccumulatedField {
  sum?: string;
  condition?: DocumentQuery;
}

interface AggregateOptions extends DocumentScopeOptions {
  /** Where the side tables of list fields found the matches of the query. */
  found?: FoundMatches | null;
}

export class AggregateQuery {
  readonly #table: string;
  readonly #dialect: SqlDialect;
  readonly #compiler: QueryCompiler;
  readonly #scope: QueryScope;

  constructor(table: string, dialect: SqlDialect, compiler: QueryCompiler, scope: QueryScope) {
    this.#table = table;
    this.#dialect = dialect;
    this.#compiler = compiler;
    this.#scope = scope;
  }

  sumOf(path: string) {
    if (baseDocumentColumns.has(path) || path.startsWith("_"))
      throw new DocumentStoreError("invalidQuery", `sum reads a model field, not "${path}"`);
    this.#compiler.fieldExpr(path);
    return this.#dialect.sumOf(path);
  }

  count(query: DocumentQuery | undefined, options: AggregateOptions): AggregateSql {
    const counted = options.found?.counted;
    if (counted) return { sql: `SELECT count(*) as count ${counted.sql}`, params: counted.params, isSteady: true };
    const rows = this.#counted(query, options);
    return { ...rows, sql: `SELECT count(*) as count ${rows.sql}` };
  }

  sum(path: string, query: DocumentQuery | undefined, options: AggregateOptions = {}): AggregateSql {
    const total = this.sumOf(path);
    const rows = this.#rows(query, "sum", options);
    return { ...rows, sql: `SELECT ${total} as total ${rows.sql}` };
  }

  /** One statement answering every field over the live rows `query` matches, the n-th as column `f<n>`. */
  static onlyCounts(fields: AccumulatedField[]) {
    return fields.every(({ sum, condition }) => sum === undefined && !condition);
  }

  insight(fields: AccumulatedField[], query?: DocumentQuery, options: AggregateOptions = {}): AggregateSql {
    const counted = options.found?.counted;
    if (counted)
      return {
        sql: `SELECT ${fields.map((_, idx) => `count(*) AS ${quoteIdent(`f${idx}`)}`).join(", ")} ${counted.sql}`,
        params: counted.params,
        isSteady: true,
      };
    //* A sum reads every row's document, so a condition tested on that read costs nothing more. With counts alone the
    //* read may stay inside an index, and a condition of its own may be served by another: each keeps its own read.
    const readsDocuments = fields.some(({ sum, condition }) => sum !== undefined && !condition);
    const columns = fields.map((field) => this.#column(field, query, readsDocuments, options));
    const select = `SELECT ${columns.map(({ sql }, idx) => `${sql} AS ${quoteIdent(`f${idx}`)}`).join(", ")}`;
    const params = columns.flatMap((column) => column.params);
    const rows = columns.find((column) => column.rows)?.rows;
    const isSteady = columns.every((column) => column.isSteady);
    return rows
      ? { sql: `${select} ${rows.sql}`, params: [...params, ...rows.params], isSteady }
      : { sql: select, params, isSteady };
  }

  #column(
    field: AccumulatedField,
    query: DocumentQuery | undefined,
    readsDocuments: boolean,
    options: AggregateOptions,
  ): AggregateSql & { rows?: AggregateSql } {
    const aggregate = field.sum === undefined ? "count(*)" : this.sumOf(field.sum);
    const operation = field.sum === undefined ? "count" : "sum";
    if (!field.condition) {
      const isCount = field.sum === undefined && !readsDocuments;
      const rows = isCount ? this.#counted(query, options) : this.#rows(query, operation, options);
      return { sql: aggregate, params: [], isSteady: rows.isSteady, rows };
    }
    const rows = this.#rows(documentQueryHelper.all(query ?? {}, field.condition), operation, options);
    const condition = this.#compiler.compile(field.condition);
    if (readsDocuments && field.sum === undefined && !condition.joins.length)
      return { ...rows, sql: `count(*) FILTER (WHERE ${condition.where})`, params: condition.params };
    return { ...rows, sql: `(SELECT ${aggregate} ${rows.sql})` };
  }

  /** The rows of a count, which reads no row at all where the search is the whole filter. */
  #counted(query: DocumentQuery | undefined, options: AggregateOptions): AggregateSql {
    return this.#rows(query, "count", options, QueryScope.isSearch(query));
  }

  #rows(
    query: DocumentQuery | undefined,
    operation: "count" | "sum",
    options: AggregateOptions = {},
    isSearch = false,
  ): AggregateSql {
    const { where, params, joins, raws } = this.#scope.safeQuery(query, operation, { ...options, isWhole: true });
    const live = isSearch ? joins[0]?.hits?.live : undefined;
    if (live) return { ...live, isSteady: true };
    return {
      sql: `FROM ${quoteIdent(this.#table)}${this.#scope.joinSql(joins)} WHERE ${where}`,
      params: [...this.#scope.joinParams(joins), ...params],
      isSteady: QueryScope.isSteady(raws),
    };
  }
}
