import { type Cls, FIELD_META } from "akanjs/base";
import type { DocumentQuery, DocumentScopeOptions, GroupOptions, LatestPerOptions } from "akanjs/document";
import { type AccumulatedField, AggregateQuery } from "./AggregateQuery";
import { AggregateReader } from "./AggregateReader";
import type { DocumentRowCodec } from "./DocumentRowCodec";
import { GroupedQuery } from "./GroupedQuery";
import { ListReader } from "./ListReader";
import { MemberReads } from "./members/MemberReads";
import type { MemberRoutes } from "./members/MemberRoutes";
import type { PreparedStatements } from "./PreparedStatements";
import type { ProjectedColumns } from "./ProjectedColumns";
import type { QueryScope } from "./QueryScope";
import { RowWires } from "./RowWires";
import type { SqlDocumentStore } from "./SqlDocumentStore";
import type { StoredRows } from "./StoredRows";
import type {
  DocumentDatabaseOwner,
  DocumentRecord,
  DocumentTextReader,
  FindManyOptions,
  ProjectedSqliteDocumentRow,
  SqlDialect,
  SqliteDocumentRow,
  TransferRow,
} from "./types";
import type { LookedRead, ValueLook } from "./ValueLook";
import { decodeDateValue, quoteIdent, WHOLE_ROW } from "./values";

export interface DocumentReaderOptions {
  owner: DocumentDatabaseOwner;
  store: SqlDocumentStore;
  dialect: SqlDialect;
  codec: DocumentRowCodec;
  rows: StoredRows;
  scope: QueryScope;
  statements: PreparedStatements;
  sides: MemberRoutes;
  look: ValueLook;
  /** Whether a document answers `key` from its class, whatever its row holds. */
  inherits: (key: string) => boolean;
}

/** What a store reads: its documents, and the counts, sums and groups of them. */
export class DocumentReader {
  readonly #owner: DocumentDatabaseOwner;
  readonly #store: SqlDocumentStore;
  readonly #codec: DocumentRowCodec;
  readonly #rows: StoredRows;
  readonly #scope: QueryScope;
  readonly #statements: PreparedStatements;
  readonly #lists: ListReader;
  readonly #members: MemberReads;
  readonly #wires: RowWires;
  readonly #aggregates: AggregateQuery;
  readonly #aggregateRows: AggregateReader;
  readonly #groups: GroupedQuery;
  readonly #look: ValueLook;

  constructor({ owner, store, dialect, codec, rows, scope, statements, sides, look, inherits }: DocumentReaderOptions) {
    const { table, schema, compiler, database } = store;
    this.#owner = owner;
    this.#store = store;
    this.#codec = codec;
    this.#rows = rows;
    this.#scope = scope;
    this.#statements = statements;
    this.#look = look;
    this.#lists = new ListReader({ owner, look, prepare: (sql) => statements.of(sql) });
    this.#members = new MemberReads({ table, dialect, scope, routes: sides, referee: this.#lists });
    this.#wires = new RowWires(database, dialect, inherits);
    this.#aggregates = new AggregateQuery(table, dialect, compiler, scope, schema.indexes);
    this.#aggregateRows = new AggregateReader(owner, statements, look);
    this.#groups = new GroupedQuery({ table, dialect, compiler, scope, schema, fields: database.doc[FIELD_META] });
  }

  async find(query: DocumentQuery | undefined, options: FindManyOptions) {
    const list = await this.#listOf(query, options);
    const columns = this.#codec.projectionOf(options.select);
    if (columns) {
      return this.#projectedOf(await this.#lists.read<ProjectedSqliteDocumentRow>(columns.sql, list), columns);
    }
    return this.#documentsOf(await this.#lists.read<SqliteDocumentRow>(WHOLE_ROW, list));
  }

  async #listOf(query: DocumentQuery | undefined, options: FindManyOptions, operation?: string) {
    const list = this.#scope.listQuery(query, options, operation);
    const found = list.matchesNone ? null : await this.#members.list(query, options);
    return found ? { ...list, ...found, race: null, deep: null, looked: null } : list;
  }

  #documentsOf(rows: SqliteDocumentRow[]) {
    return this.#lists.map(rows, (row) =>
      this.#rows.readAs(
        this.#rows.withStoredRow(this.#store.hydrate(this.#codec.fromRow(row), undefined, { track: false }), row),
        row,
      ),
    );
  }

  #projectedOf(rows: ProjectedSqliteDocumentRow[], columns: ProjectedColumns) {
    return this.#lists.map(rows, (row) =>
      this.#rows.readAs(
        this.#rows.withStoredRow(
          this.#store.hydrate(this.#codec.fromProjectedRow(row, columns), undefined, { track: false }),
          { row, columns },
        ),
        row,
      ),
    );
  }

  textReader(light: Cls): DocumentTextReader | null {
    const wire = this.#wires.take(light);
    if (!wire) return null;
    return async (query, options = {}) => {
      const list = await this.#listOf(query, options);
      const text = wire.textOf(await this.#lists.read<ProjectedSqliteDocumentRow>(wire.columns, list));
      if (text === null) this.#wires.rest(light);
      return text;
    };
  }

  async findIds(query: DocumentQuery | undefined, options: Omit<FindManyOptions, "select">) {
    const list = await this.#listOf(query, options, "findIds");
    const rows = await this.#lists.read<{ id: string }>(quoteIdent("id"), list);
    return rows.map((row) => row.id);
  }

  async exportRows(after: string, limit: number): Promise<TransferRow[]> {
    const rows = await this.#owner
      .getConnection()
      .prepare(
        `SELECT ${WHOLE_ROW} FROM ${quoteIdent(this.#store.table)} WHERE "id" > ? ORDER BY "id" LIMIT ${Math.trunc(limit)}`,
      )
      .all<SqliteDocumentRow>(after);
    const epoch = (value: unknown) => decodeDateValue(value)?.valueOf() ?? null;
    return rows.map((row) => ({
      id: row.id,
      createdAt: epoch(row.createdAt) ?? 0,
      updatedAt: epoch(row.updatedAt) ?? 0,
      removedAt: epoch(row.removedAt),
      _doc: JSON.parse(row._doc) as Record<string, unknown>,
    }));
  }

  async count(query: DocumentQuery | undefined, options: DocumentScopeOptions) {
    const found = await this.#members.matches(query, { ...options, isCount: true });
    const of = (from?: string) => this.#aggregates.count(query, { ...options, found, from });
    const looked = found ? null : { query, of };
    const row = await this.#aggregateRows.first<{ count: number }>(of(), looked);
    return row?.count ?? 0;
  }

  async sum(path: string, query: DocumentQuery | undefined) {
    const found = await this.#members.matches(query);
    const of = (from?: string) => this.#aggregates.sum(path, query, { found, from });
    const looked = found ? null : { query, of };
    const row = await this.#aggregateRows.first<{ total: number | string | null }>(of(), looked);
    return Number(row?.total ?? 0);
  }

  async insight(query: DocumentQuery | undefined) {
    const insightFields = this.#store.constant.insight[FIELD_META];
    const result: DocumentRecord = {};
    const accumulated: (AccumulatedField & { key: string })[] = [];
    for (const [key, field] of Object.entries(insightFields)) {
      const props = field.getProps();
      result[key] = props.default;
      if (!props.accumulate) continue;
      const asked = props.accumulate as { $sum?: unknown } & DocumentQuery;
      const { $sum: sumPath, ...beside } = asked;
      const condition = sumPath === undefined ? asked : beside;
      //* `{ $sum: "<field>", ...condition }` adds the field up over the rows the condition matches; `$sum: 1` counts them.
      if (typeof sumPath === "string")
        accumulated.push({ key, sum: sumPath, condition: Object.keys(beside).length ? beside : undefined });
      else if (typeof asked === "object" && DocumentReader.#isCondition(condition))
        accumulated.push({ key, condition });
      else accumulated.push({ key });
    }
    if (!accumulated.length) return result;
    const found = await this.#members.matches(query, { isCount: AggregateQuery.onlyCounts(accumulated) });
    const of = (from?: string) => this.#aggregates.insight(accumulated, query, { found, from });
    const looked = found ? null : { query, of };
    const row = await this.#aggregateRows.first<Record<string, number | string | null>>(of(), looked);
    accumulated.forEach(({ key }, idx) => {
      result[key] = Number(row?.[`f${idx}`] ?? 0);
    });
    return result;
  }

  static #isCondition(accumulate: object) {
    const keys = Object.keys(accumulate);
    return keys.length > 0 && !keys.some((key) => key.startsWith("$"));
  }

  async group(query: DocumentQuery | undefined, options: GroupOptions) {
    const grouped = this.#groups.group(query, options, await this.#members.matches(query));
    if (!grouped) return [];
    return (await this.#rowsOf<Record<string, unknown>>(query, grouped.of)).map(grouped.rowOf);
  }

  async #rowsOf<Row>(query: DocumentQuery | undefined, of: LookedRead["of"]) {
    return await this.#look.read(
      of(quoteIdent(this.#store.table)),
      { query, of },
      async ({ sql, params }) => await this.#statements.of(sql).all<Row>(...params),
    );
  }

  async latestPer(query: DocumentQuery | undefined, options: LatestPerOptions) {
    const columns = this.#codec.projectionOf(undefined);
    const latest = this.#groups.latestPer(query, options, columns?.sql);
    if (!latest) return [];
    if (columns) return this.#projectedOf(await this.#rowsOf<ProjectedSqliteDocumentRow>(query, latest), columns);
    return this.#documentsOf(await this.#rowsOf<SqliteDocumentRow>(query, latest));
  }
}
