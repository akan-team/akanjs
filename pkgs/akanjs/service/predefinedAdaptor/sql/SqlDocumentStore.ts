import { type Cls, dayjs, FIELD_META } from "akanjs/base";
import { Logger } from "akanjs/common";
import type { ConstantModel } from "akanjs/constant";
import {
  baseDocumentColumns,
  type DatabaseModel,
  type DocumentPurgeOptions,
  type DocumentQuery,
  type DocumentSchema,
  type DocumentScopeOptions,
  type DocumentTouchOptions,
  type DocumentUpdateInput,
  type DocumentUpdateOptions,
  type GroupOptions,
  type LatestPerOptions,
  NoDocumentError,
} from "akanjs/document";
import { DocumentStoreError } from "../../documentStoreError";
import { type AccumulatedField, AggregateQuery } from "./AggregateQuery";
import { DeclaredIndexes } from "./DeclaredIndexes";
import { SqliteDialect } from "./dialect/sqlite";
import { DocumentHydrator } from "./DocumentHydrator";
import { DocumentRowCodec } from "./DocumentRowCodec";
import { DocumentWriter } from "./DocumentWriter";
import { GroupedQuery } from "./GroupedQuery";
import { LeadingNulls } from "./LeadingNulls";
import type { ListReferee } from "./ListRace";
import { ListReader } from "./ListReader";
import { ListRoutes } from "./ListRoutes";
import { MemberReads } from "./members/MemberReads";
import { MemberRoutes } from "./members/MemberRoutes";
import { PreparedStatements } from "./PreparedStatements";
import { QueryCompiler } from "./QueryCompiler";
import { QueryScope } from "./QueryScope";
import { QueryWriter } from "./QueryWriter";
import { RowImport } from "./RowImport";
import { RowWires } from "./RowWires";
import { SqlTableSchema } from "./SqlTableSchema";
import { type StoredRead, StoredRows } from "./StoredRows";
import type {
  AggregateSql,
  DocumentDatabaseOwner,
  DocumentRecord,
  DocumentTextReader,
  DocumentWriteListener,
  FindIdOptions,
  FindManyOptions,
  FindOneOptions,
  IndexedAggregate,
  ProjectedSqliteDocumentRow,
  PrunedIndex,
  SqlDialect,
  SqlFrag,
  SqliteDocumentRow,
  TransferRow,
  UndeclaredIndex,
  UpsertByIdOptions,
  WriteHookOptions,
} from "./types";
import { UniqueKeys } from "./UniqueKeys";
import { UpdateCompiler } from "./UpdateCompiler";
import { assertStorableJson, decodeDateValue, quoteIdent } from "./values";
import { WholeRead } from "./WholeRead";
import { WriteListeners } from "./WriteListeners";

const isAccumulateCondition = (accumulate: object) => {
  const keys = Object.keys(accumulate);
  return keys.length > 0 && !keys.some((key) => key.startsWith("$"));
};

export class SqlDocumentStore {
  readonly schema: DocumentSchema;
  readonly table: string;
  readonly compiler: QueryCompiler;
  readonly updateCompiler: UpdateCompiler;
  readonly #statements: PreparedStatements;
  readonly #tableSchema: SqlTableSchema;
  readonly #codec: DocumentRowCodec;
  readonly #scope: QueryScope;
  readonly #rows: StoredRows;
  readonly #hydrator: DocumentHydrator;
  readonly #wires: RowWires;
  readonly #writer: DocumentWriter;
  readonly #queryWriter: QueryWriter;
  readonly #aggregates: AggregateQuery;
  readonly #groups: GroupedQuery;
  readonly #writes: WriteListeners;
  readonly #lists: ListReader;
  readonly #members: MemberReads;
  #ensured: Promise<void> | null = null;
  static readonly #logger = new Logger("SqlDocumentStore");

  constructor(
    private readonly owner: DocumentDatabaseOwner,
    readonly constant: ConstantModel,
    readonly database: DatabaseModel,
    schema: DocumentSchema,
    private readonly dialect: SqlDialect = new SqliteDialect(),
  ) {
    this.schema = schema;
    this.table = database.refName;
    const fields = database.doc[FIELD_META];
    // Resolved per compile: the store exists before the adaptor's `onInit` builds the search index.
    this.compiler = new QueryCompiler(fields, dialect, this.table, () => this.owner.getSearchIndex());
    this.updateCompiler = new UpdateCompiler(fields, dialect);
    const logger = SqlDocumentStore.#logger;
    this.#statements = new PreparedStatements(owner);
    this.#writes = new WriteListeners({ owner, table: this.table, logger });
    this.#tableSchema = new SqlTableSchema({
      owner,
      table: this.table,
      schema,
      constant,
      database,
      dialect,
      compiler: this.compiler,
      logger,
    });
    const listRoutes = new ListRoutes(schema, this.compiler);
    this.#codec = new DocumentRowCodec(database, this.table, dialect, this.compiler);
    const leadingNulls = dialect.name === "postgres" ? new LeadingNulls(schema, this.compiler) : null;
    const wholeRead =
      dialect.name === "sqlite"
        ? new WholeRead(schema, this.compiler, () => this.owner.liveShareOf?.(this.table))
        : null;
    this.#scope = new QueryScope({
      table: this.table,
      compiler: this.compiler,
      dialect,
      leadingNulls,
      listRoutes,
      wholeRead,
    });
    this.#rows = new StoredRows(owner, this, this.#codec, logger);
    this.#hydrator = new DocumentHydrator(this, this.#codec, this.#rows);
    this.#wires = new RowWires(database, dialect, (key) => this.#hydrator.inherits(key));
    const declared = new DeclaredIndexes({ table: this.table, schema, dialect, compiler: this.compiler });
    const unique = new UniqueKeys({ table: this.table, dialect, declared });
    this.#writer = new DocumentWriter({
      owner,
      store: this,
      dialect,
      codec: this.#codec,
      rows: this.#rows,
      scope: this.#scope,
      unique,
      prepare: (sql) => this.#statements.of(sql, { isForWrite: true }),
      written: (doc, previous) => this.#writes.tell({ doc, previous }),
    });
    this.#lists = new ListReader({ owner, prepare: (sql) => this.#statements.of(sql) });
    const { engine, tables } = this.#tableSchema.members;
    const memberRoutes = new MemberRoutes({
      engine,
      lists: listRoutes,
      isList: (path) => this.compiler.isArrayPath(path),
      ready: () => tables.ready(),
    });
    const membersBy = (referee: ListReferee) =>
      new MemberReads({ table: this.table, dialect, scope: this.#scope, routes: memberRoutes, referee });
    this.#members = membersBy(this.#lists);
    const writeReferee = new ListReader({
      owner,
      prepare: (sql) => this.#statements.of(sql, { isForWrite: true }),
    });
    this.#queryWriter = new QueryWriter({
      owner,
      store: this,
      dialect,
      scope: this.#scope,
      referee: writeReferee,
      members: membersBy(writeReferee),
      unique,
    });
    this.#aggregates = new AggregateQuery(this.table, dialect, this.compiler, this.#scope, schema.indexes);
    this.#groups = new GroupedQuery({
      table: this.table,
      dialect,
      compiler: this.compiler,
      scope: this.#scope,
      schema,
      fields,
    });
  }

  ensure() {
    const prepare = async () => {
      await this.#tableSchema.ensure();
      await this.owner.indexesBuilt?.(this.table);
    };
    this.#ensured ??= this.owner.preparing?.(prepare) ?? prepare();
    return this.#ensured;
  }

  /** Stops what `ensure()` left running in the background; the next start goes on with it. */
  async close() {
    await this.#tableSchema.members.tables.close();
  }

  onWrite(listener: DocumentWriteListener) {
    return this.#writes.add(listener);
  }

  undeclaredIndexes(): Promise<UndeclaredIndex[]> {
    return this.#tableSchema.undeclaredIndexes();
  }

  pruneUndeclaredIndexes(): Promise<PrunedIndex[]> {
    return this.#tableSchema.pruneUndeclaredIndexes();
  }

  async create(data: DocumentRecord, { runSaveHooks = true }: WriteHookOptions = {}) {
    return await this.#writer.create(data, { runSaveHooks });
  }

  async createMany(data: DocumentRecord[]) {
    return await this.#writer.createMany(data);
  }

  async clone(data: DocumentRecord & { id: string }) {
    return this.create(data);
  }

  //* The write a sync or a backfill repeats safely: the row under the record's own id is written whole, a second run
  //* lands on the same row, and no hook runs — what arrives was validated where it was made. A live room learns nothing.
  async upsertById(
    data: DocumentRecord & { id: string },
    { preserveTimestamps = false, where, withRemoved }: UpsertByIdOptions = {},
  ) {
    return await this.#writes.after(await this.#writer.upsertById(data, { preserveTimestamps, where, withRemoved }));
  }

  async update(id: string, patch: DocumentRecord, options: WriteHookOptions = {}) {
    return await this.#writer.update(id, patch, options);
  }

  async remove(id: string) {
    return this.update(id, { removedAt: dayjs() }, { runSaveHooks: false, crudType: "remove" });
  }

  /** Up to `limit` stored rows after the id `after`, in id order and removed ones included. */
  async exportRows(after: string, limit: number): Promise<TransferRow[]> {
    const rows = await this.owner
      .getConnection()
      .prepare(
        `SELECT "id", "createdAt", "updatedAt", "removedAt", "_doc" FROM ${quoteIdent(this.table)} WHERE "id" > ? ORDER BY "id" LIMIT ${Math.trunc(limit)}`,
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

  /** Rows as another database stored them: a taken id is replaced, and no hook runs or field is derived. */
  async importRows(rows: TransferRow[]) {
    const write = async () =>
      await RowImport.write(
        this.owner.getConnection(),
        { name: this.table, columns: [...baseDocumentColumns, "_doc"], key: ["id"] },
        rows.map((row) => ({ ...row, _doc: assertStorableJson(JSON.stringify(row._doc), this.table) })),
        { _doc: this.dialect.docValuePlaceholder() },
      );
    if (this.owner.transaction) await this.owner.transaction(write);
    else await write();
    await this.#writes.tell();
  }

  // One atomic UPDATE firing no document hooks, as MongoDB query middleware skips document middleware; per-document
  // hooks need `create`/`update(id)`/`remove(id)`/`.save()`.
  async updateOneByQuery(query: DocumentQuery, update: DocumentUpdateInput, options: DocumentUpdateOptions = {}) {
    if (options.upsert && options.withRemoved)
      throw new DocumentStoreError(
        "invalidQuery",
        `updateOneByQuery on "${this.table}" takes upsert or { withRemoved: true }, not both: a match would stay removed while a miss inserts a live row`,
      );
    return await this.#writes.after(await this.#queryWriter.updateOne(query, update, options, "updateOneByQuery"));
  }

  async updateManyByQuery(
    query: DocumentQuery,
    update: DocumentUpdateInput,
    options: DocumentScopeOptions & DocumentTouchOptions = {},
  ) {
    return await this.#writes.after(await this.#queryWriter.updateMany(query, update, options, "updateManyByQuery"));
  }

  // No scope: an already-removed row keeps its `removedAt`, so a cascade reaching it again changes nothing.
  async removeManyByQuery(query: DocumentQuery) {
    // "remove", not "delete": the row survives; `purgeManyByQuery` is the DELETE.
    return await this.#writes.after(
      await this.#queryWriter.updateMany(query, { removedAt: dayjs() }, {}, "removeManyByQuery"),
    );
  }

  async removeOneByQuery(query: DocumentQuery) {
    // The newest match, reported as counts rather than an id: for "at most one of these", not a queue.
    return await this.#writes.after(
      await this.#queryWriter.updateOne(query, { removedAt: dayjs() }, {}, "removeOneByQuery"),
    );
  }

  //* Live and removed rows alike, unlike every other write: retention purges by age, and most rows past it were removed
  //* long ago. The search mirror's rows go through its AFTER DELETE trigger; no hook, cascade or live room runs.
  async purgeManyByQuery(query: DocumentQuery, options?: DocumentPurgeOptions) {
    return await this.#writes.after(await this.#queryWriter.purgeMany(query, options));
  }

  async bulkWrite(
    operations: { updateOne: { filter: DocumentQuery; update: DocumentUpdateInput; upsert?: boolean } }[],
  ) {
    // All or none, unlike MongoDB's ordered bulkWrite, which keeps the writes before the one that failed.
    const write = async () => {
      let matchedCount = 0;
      let modifiedCount = 0;
      let upsertedId: string | null = null;
      for (const operation of operations) {
        const result = await this.updateOneByQuery(operation.updateOne.filter, operation.updateOne.update, {
          upsert: operation.updateOne.upsert,
        });
        matchedCount += result.matchedCount;
        modifiedCount += result.modifiedCount;
        upsertedId ??= result.upsertedId ?? null;
      }
      return { acknowledged: true, matchedCount, modifiedCount, upsertedId };
    };
    return this.owner.transaction ? await this.owner.transaction(write) : await write();
  }

  async find(query?: DocumentQuery, options: FindManyOptions = {}) {
    const list = await this.#listOf(query, options);
    const projection = this.#codec.resolveProjection(options.select);
    if (projection) {
      const rows = await this.#lists.read<ProjectedSqliteDocumentRow>(this.#codec.projectionSql(projection), list);
      return this.#lists.map(rows, (row) =>
        this.#rows.readAs(
          this.#rows.withStoredRow(
            this.hydrate(this.#codec.fromProjectedRow(row, projection), undefined, { track: false }),
            { row, fields: projection },
          ),
          row,
        ),
      );
    }
    return this.#documentsOf(await this.#lists.read<SqliteDocumentRow>(list.star, list));
  }

  async #listOf(query: DocumentQuery | undefined, options: FindManyOptions, operation?: string) {
    const list = this.#scope.listQuery(query, options, operation);
    const found = await this.#members.list(query, options);
    return found ? { ...list, ...found, race: null, deep: null } : list;
  }

  #documentsOf(rows: SqliteDocumentRow[]) {
    return this.#lists.map(rows, (row) =>
      this.#rows.readAs(
        this.#rows.withStoredRow(this.hydrate(this.#codec.fromRow(row), undefined, { track: false }), row),
        row,
      ),
    );
  }

  textReader(light: Cls): DocumentTextReader | null {
    //? A store that overrides how it reads or builds a document answers with that document.
    const { find, hydrate } = SqlDocumentStore.prototype;
    if (this.find !== find || this.hydrate !== hydrate) return null;
    const wire = this.#wires.take(light);
    if (!wire) return null;
    return async (query, options = {}) => {
      const list = await this.#listOf(query, options);
      const text = wire.textOf(await this.#lists.read<ProjectedSqliteDocumentRow>(wire.columns, list));
      if (text === null) this.#wires.rest(light);
      return text;
    };
  }

  async findIds(query?: DocumentQuery, options: Omit<FindManyOptions, "select"> = {}) {
    const list = await this.#listOf(query, options, "findIds");
    const rows = await this.#lists.read<{ id: string }>(`${quoteIdent(this.table)}."id"`, list);
    return rows.map((row) => row.id);
  }

  async findOne(query?: DocumentQuery, options: FindOneOptions = {}) {
    return (await this.find(query, { ...options, limit: 1, sample: options.sample ? 1 : undefined })).at(0) ?? null;
  }

  async findId(query?: DocumentQuery, options: FindIdOptions = {}) {
    return (await this.findIds(query, { ...options, limit: 1, sample: options.sample ? 1 : undefined })).at(0) ?? null;
  }

  async pickOne(query?: DocumentQuery, options: FindOneOptions = {}) {
    const doc = await this.findOne(query, options);
    if (!doc) throw new NoDocumentError(`No Document (${this.table}): ${JSON.stringify(query)}`);
    return doc;
  }

  async pickById(id: string) {
    const doc = await this.findOne({ id } as DocumentQuery);
    if (!doc) throw new NoDocumentError(`No Document (${this.table}): ${id}`, { lookup: { refName: this.table, id } });
    return doc;
  }

  async exists(query?: DocumentQuery, options: DocumentScopeOptions = {}) {
    return this.findId(query, options);
  }

  async count(query?: DocumentQuery, options: DocumentScopeOptions = {}) {
    const found = await this.#members.matches(query, { ...options, isCount: true });
    const row = await this.#aggregate<{ count: number }>(this.#aggregates.count(query, { ...options, found }));
    return row?.count ?? 0;
  }

  /** The stored numbers at `path` added up over the live rows the query matches; 0 when none. */
  async sum(path: string, query?: DocumentQuery) {
    const found = await this.#members.matches(query);
    const row = await this.#aggregate<{ total: number | string | null }>(this.#aggregates.sum(path, query, { found }));
    return Number(row?.total ?? 0);
  }

  async insight(query?: DocumentQuery) {
    const insightFields = this.constant.insight[FIELD_META];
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
      else if (typeof props.accumulate === "object" && isAccumulateCondition(props.accumulate))
        accumulated.push({ key, condition: props.accumulate as DocumentQuery });
      else accumulated.push({ key });
    }
    if (!accumulated.length) return result;
    const row = await this.#aggregate<Record<string, number | string | null>>(
      this.#aggregates.insight(accumulated, query, {
        found: await this.#members.matches(query, { isCount: AggregateQuery.onlyCounts(accumulated) }),
      }),
    );
    accumulated.forEach(({ key }, idx) => {
      result[key] = Number(row?.[`f${idx}`] ?? 0);
    });
    return result;
  }

  async group(query: DocumentQuery | undefined, options: GroupOptions): Promise<any[]> {
    const { sql, params, rowOf } = this.#groups.group(query, options, await this.#members.matches(query));
    return (await this.#statements.of(sql).all(...params)).map(rowOf);
  }

  async latestPer(query: DocumentQuery | undefined, options: LatestPerOptions) {
    const { sql, params } = this.#groups.latestPer(query, options);
    return this.#documentsOf(await this.#statements.of(sql).all<SqliteDocumentRow>(...params));
  }

  /** `track` buys `isModified()` with a deep clone of the row; only the read paths opt out. */
  hydrate(data: DocumentRecord, originalData: DocumentRecord = data, { track = true }: { track?: boolean } = {}) {
    return this.#hydrator.hydrate(data, originalData, { track });
  }

  serialize(doc: DocumentRecord) {
    return JSON.stringify(this.#codec.toRow(doc));
  }

  deserialize(text: string) {
    return this.hydrate(this.#codec.fromRow(JSON.parse(text) as SqliteDocumentRow), undefined, { track: false });
  }

  /** Another instance of a read document, built from the row it was read as, so what either is set to stays its own. */
  rehydrate(doc: DocumentRecord) {
    const stored = (doc as Record<symbol, StoredRead | undefined>)[StoredRows.storedRow];
    if (!stored) return this.deserialize(this.serialize(doc));
    const copy = this.#rows.withStoredRow(this.#rows.hydrateStored(stored, String(doc.id)), stored);
    return this.#rows.readAs(copy, { removedAt: (doc as Record<symbol, unknown>)[StoredRows.readRemoved] });
  }

  async #aggregate<Row>({ sql, params, isSteady, indexed }: AggregateSql) {
    const read = async () => await this.#statements.of(sql).get<Row>(...params);
    if (indexed && (await this.#isServed(indexed)))
      return await this.#steadily(indexed, async () => {
        const row = await this.#statements.of(indexed.sql).get<Row & { exact: number }>(...indexed.params);
        return row?.exact ? row : await read();
      });
    return isSteady ? await this.#steadily({ sql, params }, read) : await read();
  }

  async #steadily<Row>({ sql, params }: SqlFrag, read: () => Promise<Row>) {
    return this.owner.readSteady ? await this.owner.readSteady(sql, params, read) : await read();
  }

  /** Whether an index holds all that is read, and leads to the rows where the statement it stands for has one that does. */
  async #isServed({ reads }: IndexedAggregate) {
    for (const { sql, plain } of reads) {
      if (!(await this.owner.readsIndexOnly?.(sql))) return false;
      if (!(await this.owner.narrowsByIndex?.(sql)) && (await this.owner.narrowsByIndex?.(plain))) return false;
    }
    return true;
  }
}
