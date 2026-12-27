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

  constructor({ owner, store, dialect, codec, rows, scope, statements, sides, inherits }: DocumentReaderOptions) {
    const { table, schema, compiler, database } = store;
    this.#owner = owner;
    this.#store = store;
    this.#codec = codec;
    this.#rows = rows;
    this.#scope = scope;
    this.#statements = statements;
    this.#lists = new ListReader({ owner, prepare: (sql) => statements.of(sql) });
    this.#members = new MemberReads({ table, dialect, scope, routes: sides, referee: this.#lists });
    this.#wires = new RowWires(database, dialect, inherits);
    this.#aggregates = new AggregateQuery(table, dialect, compiler, scope, schema.indexes);
    this.#aggregateRows = new AggregateReader(owner, statements);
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
    return found ? { ...list, ...found, race: null, deep: null } : list;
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
    const row = await this.#aggregateRows.first<{ count: number }>(
      this.#aggregates.count(query, { ...options, found }),
    );
    return row?.count ?? 0;
  }

  async sum(path: string, query: DocumentQuery | undefined) {
    const found = await this.#members.matches(query);
    const row = await this.#aggregateRows.first<{ total: number | string | null }>(
      this.#aggregates.sum(path, query, { found }),
    );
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
      const { $sum: sumPath, ...condition } = props.accumulate as { $sum?: unknown } & DocumentQuery;
      //* `{ $sum: "<field>", ...condition }` adds the field up over the rows the condition also matches.
      if (typeof sumPath === "string")
        accumulated.push({ key, sum: sumPath, condition: Object.keys(condition).length ? condition : undefined });
      else if (typeof props.accumulate === "object" && DocumentReader.#isCondition(props.accumulate))
        accumulated.push({ key, condition: props.accumulate as DocumentQuery });
      else accumulated.push({ key });
    }
    if (!accumulated.length) return result;
    const row = await this.#aggregateRows.first<Record<string, number | string | null>>(
      this.#aggregates.insight(accumulated, query, {
        found: await this.#members.matches(query, { isCount: AggregateQuery.onlyCounts(accumulated) }),
      }),
    );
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
    return (await this.#statements.of(grouped.sql).all(...grouped.params)).map(grouped.rowOf);
  }

  async latestPer(query: DocumentQuery | undefined, options: LatestPerOptions) {
    const columns = this.#codec.projectionOf(undefined);
    const latest = this.#groups.latestPer(query, options, columns?.sql);
    if (!latest) return [];
    const statement = this.#statements.of(latest.sql);
    if (columns) return this.#projectedOf(await statement.all<ProjectedSqliteDocumentRow>(...latest.params), columns);
    return this.#documentsOf(await statement.all<SqliteDocumentRow>(...latest.params));
  }
}
