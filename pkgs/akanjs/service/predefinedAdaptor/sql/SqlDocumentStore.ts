import { type Cls, dayjs, FIELD_META } from "akanjs/base";
import { Logger } from "akanjs/common";
import type { ConstantModel } from "akanjs/constant";
import {
  type DatabaseModel,
  type DocumentBatchOptions,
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
import { UnsetFields } from "../../../common/unsetFields";
import { DocumentStoreError } from "../../documentStoreError";
import { BuiltIndexes } from "./BuiltIndexes";
import { DeclaredIndexes } from "./DeclaredIndexes";
import { SqliteDialect } from "./dialect/sqlite";
import { DocumentHydrator } from "./DocumentHydrator";
import { DocumentReader } from "./DocumentReader";
import { DocumentRowCodec } from "./DocumentRowCodec";
import { DocumentWriter } from "./DocumentWriter";
import { LeadingNulls } from "./LeadingNulls";
import { ListReader } from "./ListReader";
import { ListRoutes } from "./ListRoutes";
import { MemberReads } from "./members/MemberReads";
import { MemberRoutes } from "./members/MemberRoutes";
import { PreparedStatements } from "./PreparedStatements";
import { QueryCompiler } from "./QueryCompiler";
import { QueryScope } from "./QueryScope";
import { QueryWriter } from "./QueryWriter";
import { SqlTableSchema } from "./SqlTableSchema";
import { type StoredRead, StoredRows } from "./StoredRows";
import type {
  DocumentDatabaseOwner,
  DocumentRecord,
  DocumentTextReader,
  DocumentWriteListener,
  FindIdOptions,
  FindManyOptions,
  FindOneOptions,
  PrunedIndex,
  SqlDialect,
  SqliteDocumentRow,
  TransferRow,
  UndeclaredIndex,
  UpsertByIdOptions,
  WriteHookOptions,
} from "./types";
import { UniqueKeys } from "./UniqueKeys";
import { UpdateCompiler } from "./UpdateCompiler";
import { ValueLook } from "./ValueLook";
import { WholeRead } from "./WholeRead";
import { WriteConflicts } from "./WriteConflicts";
import { WriteListeners } from "./WriteListeners";
import { WrittenDates } from "./WrittenDates";

const logger = new Logger("SqlDocumentStore");

export class SqlDocumentStore {
  readonly schema: DocumentSchema;
  readonly table: string;
  readonly compiler: QueryCompiler;
  readonly updateCompiler: UpdateCompiler;
  readonly #tableSchema: SqlTableSchema;
  readonly #codec: DocumentRowCodec;
  readonly #rows: StoredRows;
  readonly #hydrator: DocumentHydrator;
  readonly #writer: DocumentWriter;
  readonly #queryWriter: QueryWriter;
  readonly #reader: DocumentReader;
  readonly #writes: WriteListeners;
  #ensured: Promise<void> | null = null;

  constructor(
    private readonly owner: DocumentDatabaseOwner,
    readonly constant: ConstantModel,
    readonly database: DatabaseModel,
    schema: DocumentSchema,
    dialect: SqlDialect = new SqliteDialect(),
  ) {
    this.schema = schema;
    this.table = database.refName;
    const fields = database.doc[FIELD_META];
    // Resolved per compile: the store exists before the adaptor's `onInit` builds the search index.
    this.compiler = new QueryCompiler(fields, dialect, this.table, () => this.owner.getSearchIndex(), {
      schema,
      crowded: () => this.owner.crowdedOf?.(this.table),
    });
    this.updateCompiler = new UpdateCompiler(fields, dialect);
    const statements = new PreparedStatements(owner);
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
    const declared = new DeclaredIndexes({ table: this.table, schema, dialect, compiler: this.compiler });
    const built =
      dialect.name === "sqlite"
        ? new BuiltIndexes({
            table: this.table,
            compiler: this.compiler,
            declared: () => declared.built(),
            plans: () => this.owner.readPlans?.(),
            told: () => this.owner.toldOf?.(this.table),
          })
        : null;
    const listRoutes = new ListRoutes(schema, this.compiler, built);
    const dates = new WrittenDates(this.table, fields);
    this.#codec = new DocumentRowCodec({ database, table: this.table, dialect, compiler: this.compiler, dates });
    const leadingNulls = dialect.name === "postgres" ? new LeadingNulls(schema, this.compiler) : null;
    const wholeRead =
      dialect.name === "sqlite"
        ? new WholeRead(schema, this.compiler, () => this.owner.liveShareOf?.(this.table))
        : null;
    const scope = new QueryScope({
      table: this.table,
      compiler: this.compiler,
      dialect,
      leadingNulls,
      listRoutes,
      wholeRead,
    });
    this.#rows = new StoredRows(owner, this, this.#codec, logger);
    this.#hydrator = new DocumentHydrator(this, this.#codec, this.#rows);
    for (const field of this.#hydrator.shadowedFields)
      logger.warn(
        `Field "${field}" of ${this.table} has the name of a method every document has. Reads and saves of a ${this.table} can fail until the field is renamed.`,
      );
    const unique = new UniqueKeys({
      table: this.table,
      schema,
      dialect,
      declared,
      compiler: this.compiler,
    });
    this.#writer = new DocumentWriter({
      owner,
      store: this,
      dialect,
      codec: this.#codec,
      rows: this.#rows,
      scope,
      unique,
      prepare: (sql) => statements.of(sql, { isForWrite: true }),
      written: (doc, previous) => this.#writes.tell({ doc, previous }),
    });
    const { engine, tables } = this.#tableSchema.members;
    const memberRoutes = new MemberRoutes({
      engine,
      lists: listRoutes,
      isList: (path) => this.compiler.isArrayPath(path),
      ready: () => tables.ready(),
    });
    const look = new ValueLook(owner, this.table, schema, this.compiler, (sql) => statements.of(sql));
    this.#reader = new DocumentReader({
      owner,
      store: this,
      dialect,
      codec: this.#codec,
      rows: this.#rows,
      scope,
      statements,
      sides: memberRoutes,
      look,
      inherits: (key) => this.#hydrator.inherits(key),
    });
    const referee = new ListReader({ owner, look, prepare: (sql) => statements.of(sql, { isForWrite: true }) });
    this.#queryWriter = new QueryWriter({
      owner,
      store: this,
      dialect,
      scope,
      referee,
      members: new MemberReads({ table: this.table, dialect, scope, routes: memberRoutes, referee }),
      look,
      unique,
      dates,
      written: () => this.#writes.tell(),
      indexes: listRoutes,
      sides: memberRoutes,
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

  async change(id: string, change: (doc: DocumentRecord) => unknown) {
    return await this.#writer.change(id, change);
  }

  async remove(id: string) {
    return this.update(id, { removedAt: dayjs() }, { runSaveHooks: false, crudType: "remove" });
  }

  async removeMany(ids: string[]) {
    return await this.#writer.removeMany(ids);
  }

  /** Up to `limit` stored rows after the id `after`, in id order and removed ones included. */
  exportRows(after: string, limit: number): Promise<TransferRow[]> {
    return this.#reader.exportRows(after, limit);
  }

  /** Rows as another database stored them: a taken id is replaced, and no hook runs or field is derived. */
  async importRows(rows: TransferRow[]) {
    await this.#writer.importRows(rows);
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
    options: DocumentScopeOptions & DocumentTouchOptions & DocumentBatchOptions = {},
  ) {
    return await this.#queryWriter.updateMany(query, update, options);
  }

  // No scope: an already-removed row keeps its `removedAt`, so a cascade reaching it again changes nothing.
  async removeManyByQuery(query: DocumentQuery, options: DocumentBatchOptions = {}) {
    // "remove", not "delete": the row survives; `purgeManyByQuery` is the DELETE.
    this.compiler.listEquals.assertRemovalMeant(query, "removeManyByQuery");
    return await this.#queryWriter.removeMany(query, options);
  }

  async removeOneByQuery(query: DocumentQuery) {
    // The newest match, reported as counts rather than an id: for "at most one of these", not a queue.
    this.compiler.listEquals.assertRemovalMeant(query, "removeOneByQuery");
    return await this.#writes.after(
      await this.#queryWriter.updateOne(query, { removedAt: dayjs() }, {}, "removeOneByQuery"),
    );
  }

  //* Live and removed rows alike, unlike every other write: retention purges by age, and most rows past it were removed
  //* long ago. The search mirror's rows go through its AFTER DELETE trigger; no hook, cascade or live room runs.
  async purgeManyByQuery(query: DocumentQuery, options?: DocumentPurgeOptions) {
    this.compiler.listEquals.assertRemovalMeant(query, "purgeManyByQuery");
    return await this.#queryWriter.purgeMany(query, options);
  }

  async bulkWrite(
    operations: { updateOne: { filter: DocumentQuery; update: DocumentUpdateInput; upsert?: boolean } }[],
  ) {
    // All or none, unlike MongoDB's ordered bulkWrite, which keeps the writes before the one that failed.
    const write = async () => {
      await this.#queryWriter.lockNamed(operations.map(({ updateOne }) => updateOne.filter));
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
    //? An insert runs `_preCreate`, which may do more than ask the database.
    if (!operations.some(({ updateOne }) => updateOne.upsert))
      return await WriteConflicts.together(this.owner, `bulkWrite of ${this.table}`, write);
    return this.owner.transaction ? await this.owner.transaction(write) : await write();
  }

  find(query?: DocumentQuery, options: FindManyOptions = {}) {
    return this.#reader.find(query, options);
  }

  textReader(light: Cls): DocumentTextReader | null {
    //? A store that overrides how it reads or builds a document answers with that document.
    const { find, hydrate } = SqlDocumentStore.prototype;
    return this.find === find && this.hydrate === hydrate ? this.#reader.textReader(light) : null;
  }

  findIds(query?: DocumentQuery, options: Omit<FindManyOptions, "select"> = {}) {
    return this.#reader.findIds(query, options);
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

  count(query?: DocumentQuery, options: DocumentScopeOptions = {}) {
    return this.#reader.count(query, options);
  }

  /** The stored numbers at `path` added up over the live rows the query matches; 0 when none. */
  sum(path: string, query?: DocumentQuery) {
    return this.#reader.sum(path, query);
  }

  insight(query?: DocumentQuery) {
    return this.#reader.insight(query);
  }

  group(query: DocumentQuery | undefined, options: GroupOptions): Promise<any[]> {
    return this.#reader.group(query, options);
  }

  latestPer(query: DocumentQuery | undefined, options: LatestPerOptions) {
    return this.#reader.latestPer(query, options);
  }

  /** `track` buys `isModified()` with a deep clone of the row; only the read paths opt out. */
  hydrate(data: DocumentRecord, originalData: DocumentRecord = data, { track = true }: { track?: boolean } = {}) {
    return this.#hydrator.hydrate(data, originalData, { track });
  }

  //? Without its stand-ins, so whoever deserializes the text can tell what the row lacks too.
  serialize(doc: DocumentRecord) {
    const unset = UnsetFields.of(doc);
    const stored = unset.length ? { ...doc, ...Object.fromEntries(unset.map((field) => [field, undefined])) } : doc;
    return JSON.stringify(this.#codec.toRow(stored));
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
}
