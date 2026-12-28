import {
  baseDocumentColumns,
  type DocumentIndexDescriptor,
  type DocumentQuery,
  documentQueryHelper,
  type DocumentScopeOptions,
} from "akanjs/document";
import { DocumentStoreError } from "../../documentStoreError";
import type { FoundMatches } from "./members/MemberReads";
import type { QueryCompiler } from "./QueryCompiler";
import { QueryScope } from "./QueryScope";
import type { AggregateSql, SqlDialect, SqlFrag } from "./types";
import { quoteIdent } from "./values";

/** One field of an insight: a count, or the sum of `sum`, over the rows `condition` also matches. */
export interface AccumulatedField {
  sum?: string;
  condition?: DocumentQuery;
}

interface AggregateOptions extends DocumentScopeOptions {
  /** Where the side tables of list fields found the matches of the query. */
  found?: FoundMatches | null;
  /** Written for an index that holds every field it names. */
  isIndexed?: boolean;
  /** The table as the statement is to name it, held to one of its indexes. */
  from?: string;
}

interface NamedField extends AccumulatedField {
  as: string;
}

interface AggregateColumn extends AggregateSql {
  /** The rows it shares with the other columns; absent for one that reads its own. */
  rows?: AggregateSql;
  read?: string;
  exact?: SqlFrag;
}

export class AggregateQuery {
  //? An index holds a stored `true` as 1, which no sum adds. Past this many ones, looking each of them up costs more
  //? than the index saves.
  static readonly #mostOnes = 10_000;
  readonly #table: string;
  readonly #dialect: SqlDialect;
  readonly #compiler: QueryCompiler;
  readonly #scope: QueryScope;
  readonly #indexes: DocumentIndexDescriptor[];

  constructor(
    table: string,
    dialect: SqlDialect,
    compiler: QueryCompiler,
    scope: QueryScope,
    indexes: DocumentIndexDescriptor[] = [],
  ) {
    this.#table = table;
    this.#dialect = dialect;
    this.#compiler = compiler;
    this.#scope = scope;
    this.#indexes = indexes;
  }

  sumOf(path: string, { isIndexed }: AggregateOptions = {}) {
    if (baseDocumentColumns.has(path) || path.startsWith("_"))
      throw new DocumentStoreError("invalidQuery", `sum reads a model field, not "${path}"`);
    const at = this.#compiler.placeOf(path);
    return (isIndexed && this.#dialect.indexedSum?.(at).sql) || this.#dialect.sumOf(at);
  }

  count(query: DocumentQuery | undefined, options: AggregateOptions): AggregateSql {
    const counted = options.found?.counted;
    if (counted) return { sql: `SELECT count(*) as count ${counted.sql}`, params: counted.params, isSteady: true };
    const rows = this.#counted(query, options);
    return { ...rows, sql: `SELECT count(*) as count ${rows.sql}` };
  }

  sum(path: string, query: DocumentQuery | undefined, options: AggregateOptions = {}): AggregateSql {
    return this.#statement([{ sum: path, as: "total" }], query, options);
  }

  static onlyCounts(fields: AccumulatedField[]) {
    return fields.every(({ sum, condition }) => sum === undefined && !condition);
  }

  /** One statement answering every field over the live rows `query` matches, the n-th as column `f<n>`. */
  insight(fields: AccumulatedField[], query?: DocumentQuery, options: AggregateOptions = {}): AggregateSql {
    const counted = options.found?.counted;
    if (counted)
      return {
        sql: `SELECT ${fields.map((_, idx) => `count(*) AS ${quoteIdent(`f${idx}`)}`).join(", ")} ${counted.sql}`,
        params: counted.params,
        isSteady: true,
      };
    const named = fields.map((field, idx) => ({ ...field, as: `f${idx}` }));
    return this.#statement(named, query, options);
  }

  #statement(fields: NamedField[], query: DocumentQuery | undefined, options: AggregateOptions): AggregateSql {
    const { reads, ...statement } = this.#written(fields, query, options);
    if (options.found || !statement.isSteady || !this.#mayReadIndex(fields)) return statement;
    const { reads: own, sql, params } = this.#written(fields, query, { ...options, isIndexed: true });
    const indexed = { sql, params, reads: own.map((read, idx) => ({ sql: read, plain: reads[idx] ?? "" })) };
    return { ...statement, indexed };
  }

  #mayReadIndex(fields: AccumulatedField[]) {
    const sums = fields.flatMap(({ sum }) => sum ?? []);
    if (!sums.length || !this.#dialect.indexedSum) return false;
    return sums.every((path) => this.#indexes.some((index) => path in index.fields));
  }

  #written(fields: NamedField[], query: DocumentQuery | undefined, options: AggregateOptions) {
    //* A sum reads every row's document, so a condition tested on that read costs nothing more. With counts alone the
    //* read may stay inside an index, and a condition of its own may be served by another: each keeps its own read.
    const readsDocuments = fields.some(({ sum, condition }) => sum !== undefined && !condition);
    const columns = fields.map((field) => this.#column(field, query, readsDocuments, options));
    const rows = columns.find((column) => column.rows)?.rows;
    const from = rows ? ` ${rows.sql}` : "";
    const exact = columns.flatMap((column) => column.exact ?? []);
    const select = [
      ...columns.map(({ sql }, idx) => `${sql} AS ${quoteIdent(fields[idx].as)}`),
      ...(exact.length ? [`${exact.map(({ sql }) => sql).join(" AND ")} AS "exact"`] : []),
    ];
    const shared = columns.filter((column) => !column.read).map(({ sql }) => sql);
    return {
      sql: `SELECT ${select.join(", ")}${from}`,
      params: [...columns, ...exact, ...(rows ? [rows] : [])].flatMap(({ params }) => params),
      isSteady: columns.every((column) => column.isSteady),
      matchesNone: columns.every((column) => column.matchesNone),
      reads: [
        ...(shared.length ? [`SELECT ${shared.join(", ")}${from}`] : []),
        ...columns.flatMap(({ read }) => read ?? []),
      ],
    };
  }

  #column(
    field: AccumulatedField,
    query: DocumentQuery | undefined,
    readsDocuments: boolean,
    options: AggregateOptions,
  ): AggregateColumn {
    const aggregate = field.sum === undefined ? "count(*)" : this.sumOf(field.sum, options);
    const operation = field.sum === undefined ? "count" : "sum";
    if (!field.condition) {
      const isCount = field.sum === undefined && !readsDocuments;
      const rows = isCount ? this.#counted(query, options) : this.#rows(query, operation, options);
      const { isSteady, matchesNone } = rows;
      return {
        sql: aggregate,
        params: [],
        isSteady,
        matchesNone,
        rows,
        exact: this.#exactOf(field, rows, options),
      };
    }
    const rows = this.#rows(documentQueryHelper.all(query ?? {}, field.condition), operation, options);
    const condition = this.#compiler.compile(field.condition);
    if (readsDocuments && field.sum === undefined && !condition.joins.length)
      return { ...rows, sql: `count(*) FILTER (WHERE ${condition.where})`, params: condition.params };
    const read = `SELECT ${aggregate} ${rows.sql}`;
    return { ...rows, sql: `(${read})`, read, exact: this.#exactOf(field, rows, options) };
  }

  /** Whether no row of `rows` holds a `true` where the index has a 1, asked in the statement that adds them up. */
  #exactOf({ sum }: AccumulatedField, rows: AggregateSql, { isIndexed }: AggregateOptions): SqlFrag | undefined {
    const held = isIndexed && sum !== undefined && this.#dialect.indexedSum?.(this.#compiler.placeOf(sum));
    if (!held) return undefined;
    const most = AggregateQuery.#mostOnes;
    const ones = `SELECT rowid ${rows.sql} AND ${held.isOne} LIMIT ${most}`;
    return {
      sql: `(SELECT count(*) < ${most} AND count(*) FILTER (WHERE ${held.isTrue}) = 0 FROM ${quoteIdent(this.#table)} WHERE rowid IN (${ones}))`,
      params: rows.params,
    };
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
    const { where, params, joins, raws, matchesNone } = this.#scope.safeQuery(query, operation, {
      ...options,
      isWhole: !options.isIndexed,
    });
    const live = isSearch ? joins[0]?.hits?.live : undefined;
    if (live) return { ...live, isSteady: true };
    return {
      sql: `FROM ${options.from ?? quoteIdent(this.#table)}${this.#scope.joinSql(joins)} WHERE ${where}`,
      params: [...this.#scope.joinParams(joins), ...params],
      isSteady: QueryScope.isSteady(raws),
      matchesNone,
    };
  }
}
