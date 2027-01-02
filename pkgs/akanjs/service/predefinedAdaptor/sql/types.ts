import type { Cls, PromiseOrObject } from "akanjs/base";
import type { ConstantModel } from "akanjs/constant";
import type {
  DatabaseModel,
  DocumentBatchOptions,
  DocumentPurgeOptions,
  DocumentQuery,
  DocumentQueryNode,
  DocumentSchema,
  DocumentScopeOptions,
  DocumentTouchOptions,
  DocumentUpdateInput,
  DocumentUpdateOperator,
  DocumentUpdateOptions,
  GroupOptions,
  LatestPerOptions,
} from "akanjs/document";
import type { ModelPathRef } from "../../../document/modelPath";
import type { SearchIndex } from "../searchIndex";
import type { SqlDocumentStore } from "./SqlDocumentStore";
import type { ToldIndex } from "./SqliteStatistics";
import type { ReadPlans } from "./ValueLook";

export interface SqliteDatabaseConfig {
  filePath?: string;
  journalMode?: "WAL" | "DELETE" | "TRUNCATE" | "PERSIST" | "MEMORY" | "OFF";
  busyTimeoutMs?: number;
  synchronous?: "OFF" | "NORMAL" | "FULL" | "EXTRA";
  foreignKeys?: boolean;
  cacheSize?: number;
  tempStore?: "DEFAULT" | "FILE" | "MEMORY";
}

export interface PostgresDatabaseConfig {
  url?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  /** A login role holding SELECT on base columns and nothing else — the one `InsightQuery` reads as. */
  insightUrl?: string;
  /**
   * How long Postgres may answer nothing at all, not even a login, before what waits for it is refused; 15 seconds by
   * default. A statement that takes longer is not affected while Postgres answers. 0 waits without end.
   */
  hangTimeoutMs?: number;
  /**
   * Behind a pooler such as PgBouncer: how long it may have no connection to Postgres for anything this server asks,
   * before what waits is refused; 60 seconds by default. 0 waits for as long as the pooler lets it.
   */
  poolerTimeoutMs?: number;
}

export interface SearchConfig {
  enabled?: boolean;
  tokenizer?: string;
  maxTerms?: number;
  maxLength?: number;
}

export interface DatabaseConfig {
  sqlite?: SqliteDatabaseConfig;
  postgres?: PostgresDatabaseConfig;
  search?: SearchConfig;
}

export interface UpsertByIdOptions extends DocumentScopeOptions {
  /** Keep the record's own `createdAt` and `updatedAt`, as a backfill from another system must. */
  preserveTimestamps?: boolean;
  /** Write over a stored row only when it matches, a removed one only with `withRemoved`; a free id still inserts. */
  where?: DocumentQuery;
}

/** The JSON text of a list; `null` when a row in it is one only `find` can answer. */
export type DocumentTextReader = (
  query?: DocumentQuery,
  options?: Omit<FindManyOptions, "select">,
) => Promise<string | null>;

export interface DocumentStore {
  ensure(): Promise<void>;
  create(data: DocumentRecord): Promise<any>;
  createMany(data: DocumentRecord[]): Promise<any[]>;
  clone(data: DocumentRecord & { id: string }): Promise<any>;
  upsertById(data: DocumentRecord & { id: string }, options?: UpsertByIdOptions): Promise<any>;
  update(id: string, patch: DocumentRecord): Promise<any>;
  /** Saves what `change` changes on the stored document and returns, with no other write to it in between. */
  change?(id: string, change: (doc: any) => unknown): Promise<any>;
  remove(id: string): Promise<any>;
  /** Removes each of `ids` as `remove` does one, all or none, and answers in their order. */
  removeMany?(ids: string[]): Promise<any[]>;
  updateOneByQuery(
    query: DocumentQuery,
    update: DocumentUpdateInput,
    options?: DocumentUpdateOptions,
  ): Promise<{ acknowledged: boolean; matchedCount: number; modifiedCount: number; upsertedId: string | null }>;
  updateManyByQuery(
    query: DocumentQuery,
    update: DocumentUpdateInput,
    options?: DocumentScopeOptions & DocumentTouchOptions & DocumentBatchOptions,
  ): Promise<{ acknowledged: boolean; matchedCount: number; modifiedCount: number }>;
  removeManyByQuery(
    query: DocumentQuery,
    options?: DocumentBatchOptions,
  ): Promise<{ acknowledged: boolean; matchedCount: number; modifiedCount: number }>;
  removeOneByQuery(
    query: DocumentQuery,
  ): Promise<{ acknowledged: boolean; matchedCount: number; modifiedCount: number; upsertedId: string | null }>;
  purgeManyByQuery(query: DocumentQuery, options?: DocumentPurgeOptions): Promise<number>;
  bulkWrite(
    operations: { updateOne: { filter: DocumentQuery; update: DocumentUpdateInput; upsert?: boolean } }[],
  ): Promise<{ acknowledged: boolean; matchedCount: number; modifiedCount: number; upsertedId: string | null }>;
  find(query?: DocumentQuery, options?: FindManyOptions): Promise<any[]>;
  /** Reads what `find` selecting `light` would be answered as; `null` where only its documents can tell. */
  textReader?(light: Cls): DocumentTextReader | null;
  findIds(query?: DocumentQuery, options?: Omit<FindManyOptions, "select">): Promise<string[]>;
  findOne(query?: DocumentQuery, options?: FindOneOptions): Promise<any | null>;
  findId(query?: DocumentQuery, options?: FindIdOptions): Promise<string | null>;
  pickOne(query?: DocumentQuery, options?: FindOneOptions): Promise<any>;
  pickById(id: string): Promise<any>;
  exists(query?: DocumentQuery, options?: DocumentScopeOptions): Promise<string | null>;
  count(query?: DocumentQuery, options?: DocumentScopeOptions): Promise<number>;
  insight(query?: DocumentQuery): Promise<any>;
  group?(query: DocumentQuery | undefined, options: GroupOptions): Promise<any[]>;
  latestPer?(query: DocumentQuery | undefined, options: LatestPerOptions): Promise<any[]>;
  hydrate(data: DocumentRecord, originalData?: DocumentRecord, options?: { track?: boolean }): any;
  /** A document as text that another process turns back into the same document. */
  serialize(doc: DocumentRecord): string;
  deserialize(text: string): any;
  rehydrate<Doc extends DocumentRecord>(doc: Doc): Doc;
  /** Hears of every write once it commits, before any post hook or `afterCommit` callback; returns the way to stop. */
  onWrite?(listener: DocumentWriteListener): () => void;
}

/** `written` names the document a write stored and the one it replaced; a write by query names neither. */
export type DocumentWriteListener = (written?: { doc: DocumentRecord; previous?: DocumentRecord }) => void;

export interface AfterCommitOptions {
  /** Runs ahead of every callback queued without it, so none of them finds its work undone. */
  first?: boolean;
}

export interface SqlResultRows<Row = Record<string, unknown>> {
  rows: Row[];
}

export interface AkanSqlStatement {
  /** How long the last call held the event loop, without its wait for other writers, where the driver tells it. */
  readonly heldMs?: number;
  run(...params: unknown[]): Promise<unknown>;
  get<Row = Record<string, unknown>>(...params: unknown[]): Promise<Row | null>;
  all<Row = Record<string, unknown>>(...params: unknown[]): Promise<Row[]>;
}

export interface PrepareOptions {
  /** A read that is a part of a write: it keeps close to what the caller read before, as the write does. */
  isForWrite?: boolean;
}

export interface AkanSqlClient {
  execute(sql: string, params?: unknown[] | Record<string, unknown>): Promise<unknown>;
  prepare(sql: string, options?: PrepareOptions): AkanSqlStatement;
  close(): Promise<void>;
}

/** A connection on which the engine itself cannot reach `_doc`. */
export interface InsightSession {
  read(statement: string, timeoutMs: number): Promise<Record<string, unknown>[]>;
  close(): Promise<void>;
}

export interface DatabaseAdaptor {
  readonly dialect?: SqlDialect;
  getConnection(): AkanSqlClient;
  getStore(constant: ConstantModel, database: DatabaseModel, schema: DocumentSchema): DocumentStore;
  /** Every model table this process has opened a store for. */
  stores?(): SqlDocumentStore[];
  transaction<T>(fn: () => PromiseOrObject<T>): Promise<T>;
  afterCommit(fn: () => PromiseOrObject<void>, options?: AfterCommitOptions): Promise<void>;
  /** The open transaction the caller runs in, as an identity: work batched across callers must not cross it. */
  transactionKey?(): object | undefined;
  /**
   * Has `write` wait inside the open transaction, for a caller that sends many at once: it is done before anything else
   * is asked there, or when the function returned is called. Left out where a statement costs no way there and back.
   */
  holdWrite?(write: () => Promise<void>): () => Promise<void>;
  // `null` without text search; declared so a service can `suspend`/`resume` around a bulk import without casting.
  getSearchIndex(): SearchIndex | null;
  openInsight?(): Promise<InsightSession>;
  /**
   * Called once an import or a migration is stored, with how many rows of each table it wrote: a planner that still
   * takes the table for the one it was before reads far too much of it. What stops it is logged, never thrown.
   */
  rowsWritten?(written: ReadonlyMap<string, number>): Promise<void>;
}

/** A model row as it is stored, `_doc` parsed — the unit a transfer between databases copies. */
export interface TransferRow {
  id: string;
  createdAt: number;
  updatedAt: number;
  removedAt: number | null;
  _doc: Record<string, unknown>;
}

export interface SqliteEnv {
  workspaceRoot?: string;
  database?: DatabaseConfig;
}

export type { TransactionContext } from "./TransactionScope";

export const RESERVED_RE =
  /^sqlite_|^_akan_meta$|^_akan_migration_run$|^_akan_migration_change$|^search_doc$|^search_fts(?:_next)?$/i;
export const REF_NAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
export const toSafeRefName = (value: string) => value.replace(/[^A-Za-z0-9_]+/g, "_").replace(/_+/g, "_");
export type DocumentRecord = Record<string, unknown>;
export type MutableDocumentRecord = Record<string, unknown>;
export type SortOption = Record<string, 1 | -1> | null | undefined;
export type ProjectionOption = Partial<Record<string, boolean>> | null | undefined;
export type FindManyOptions = DocumentScopeOptions & {
  sort?: SortOption;
  skip?: number | null;
  limit?: number | null;
  sample?: number;
  select?: ProjectionOption;
};
export type FindOneOptions = DocumentScopeOptions & {
  sort?: SortOption;
  skip?: number | null;
  sample?: boolean;
  select?: ProjectionOption;
};
export type FindIdOptions = DocumentScopeOptions & { sort?: SortOption; skip?: number | null; sample?: boolean };
/** Fields of a document as its row held them when they were read or last written, each as comparable text. */
export type ReadValues = Map<string, string | undefined>;
export type WriteHookOptions = DocumentTouchOptions & {
  runSaveHooks?: boolean;
  crudType?: "update" | "remove";
  /** What a write must still find stored, else it is refused. */
  expected?: ReadValues;
};
export type QueryOperatorName = Extract<DocumentQueryNode, { kind: "op" }>["op"];
export interface SqliteDocumentRow {
  id: string;
  createdAt: number | string;
  updatedAt: number | string;
  removedAt?: number | string | null;
  _doc: string;
}
export type ProjectedSqliteDocumentRow = Omit<SqliteDocumentRow, "_doc"> & Record<string, unknown>;

export interface ConcurrentIndexBuild {
  name: string;
  /** Where a replacement is built before it takes `name` over. */
  next: string;
  create: (name: string) => string;
  /** The index exists under a different descriptor and is rebuilt; otherwise it is built only if missing. */
  replace: boolean;
  table?: string;
  /** Every index declared on `table`: whichever process builds one of them, the others wait for it. */
  declared?: string[];
  /** Where the index is recorded once it is built. A process that waited for the same build finds it there. */
  record?: { key: string; hash: string };
}

export interface UndeclaredIndex {
  table: string;
  name: string;
  unique: boolean;
}

export interface PrunedIndex extends UndeclaredIndex {
  error?: string;
}

export interface DocumentDatabaseOwner {
  getConnection(): AkanSqlClient;
  getSearchIndex(): SearchIndex | null;
  getMeta(key: string): Promise<string | undefined> | string | undefined;
  setMeta(key: string, value: string): Promise<void>;
  listMeta(prefix: string): Promise<{ key: string; value: string }[]> | { key: string; value: string }[];
  deleteMeta(key: string): Promise<void>;
  afterCommit(fn: () => PromiseOrObject<void>, options?: AfterCommitOptions): Promise<void>;
  transaction?<T>(fn: () => PromiseOrObject<T>): Promise<T>;
  /** The open transaction the caller runs in, as an identity. */
  transactionKey?(): object | undefined;
  /** `read`'s result, or the one the same statement and params last gave if nothing was written since. */
  readSteady?<T>(sql: string, params: readonly unknown[], read: () => Promise<T>): Promise<T>;
  /**
   * Runs `fn` as the only schema change, each process finding what the one before it made: Postgres races two
   * `CREATE … IF NOT EXISTS` into a duplicate-key error, and SQLite would build one replaced index in every replica.
   */
  lockSchema?<T>(fn: () => Promise<T>): Promise<T>;
  /** Called once the indexes `table` declares are built. */
  indexesBuilt?(table: string): Promise<void>;
  /** The part of `table`'s rows that is live, between 0 and 1, or undefined while it is not known. */
  liveShareOf?(table: string): number | undefined;
  /** The numbers SQLite was told of each index of `table`, by what follows the name in the statement that made it. */
  toldOf?(table: string): ReadonlyMap<string, ToldIndex> | undefined;
  /** The conditions, as in its statement, of each index of `table` known to hold a large part of the rows. */
  crowdedOf?(table: string): ReadonlySet<string> | undefined;
  /** Runs what prepares a table at boot, whose writes wait far longer than a request's for another process's. */
  preparing?<T>(run: () => Promise<T>): Promise<T>;
  hasTable?(table: string): Promise<boolean>;
  /** The schema the tables are in, where the database has several. */
  schemaName?(): string;
  /** Whether `sql` is answered from an index alone, in the index's own order, without reading one stored row. */
  readsIndexOnly?(sql: string): Promise<boolean>;
  /**
   * Whether `sql` reads one table, through an index that narrows it by more than whether a row is live, and answers at
   * least `terms` of its comparisons.
   */
  narrowsByIndex?(sql: string, terms?: number): Promise<boolean>;
  /** By which indexes SQLite reads the tables of a file; null for a database held in memory, which it cannot tell. */
  readPlans?(): ReadPlans | null;
  hasValidIndex?(name: string): Promise<boolean>;
  /** The `definition` `indexesOf` would read for each index, without building it on `table`; undefined if unknown. */
  indexDefinitions?(table: string, indexes: Omit<CreateIndexProps, "name">[]): Promise<(string | undefined)[]>;
  /** Lets the role `InsightQuery` reads as see the table's base columns, and never `_doc`. */
  grantInsight?(table: string): Promise<void>;
  /** Builds an index on a table that already holds rows without blocking its writes; never inside a transaction. */
  buildIndexConcurrently?(build: ConcurrentIndexBuild): Promise<void>;
  /** Drops an index without blocking its table's reads and writes; never inside a transaction. `declared`: its table's. */
  dropIndexConcurrently?(name: string, table?: string, declared?: string[]): Promise<void>;
  /** Drops what a start that ended early left beside a declared index, unless a server works on the table's indexes. */
  dropIndexLeftAside?(name: string, table: string, declared: string[]): Promise<void>;
}

/** A page far down a list, read from the time its first row was written instead of past every row above it. */
export interface DeepPageSql {
  /** Finds that time; worth it only where an index answers it alone. */
  walk: string;
  head: string;
  tail: string;
  args: unknown[];
}

export interface SqlFrag {
  sql: string;
  params: unknown[];
}

/** What a driver tells of a value a unique index refused: the index, or the columns of a key without one. */
export interface DuplicateKey {
  table?: string;
  index?: string;
  columns?: string[];
}

/** What Postgres tells of a value too long for an index: the index, unless it did not get as far as asking which. */
export interface LongValue {
  table?: string;
  index?: string;
}

/** The matches of a search as a set, for rows read in another order than the search finds them in. */
export interface SearchHits {
  /** Counts them as `hits`, from the index alone. */
  count: SqlFrag;
  /** Whether a row of the model's table is one, without its score. */
  holds: SqlFrag;
  /** The live rows of the model among them, for a count alone; absent while the index may lack some or hold others. */
  live?: SqlFrag;
  /** Pages by relevance that score the newest of them alone; absent where the filter asks for more than they tell. */
  newest?: NewestHits;
}

export interface NewestHits {
  /** Returns a row where there are more matches than are scored. */
  beyond: SqlFrag;
  /** The rows of one page among those `filter` holds for: the newest by score, then the rest from the newest back. */
  page(filter: SqlFrag, limit: number, skip: number): SqlFrag;
}

/** Reads `columns` of the rows an index narrows a filter to, every match of the filter among them. */
export type IndexedRows = (columns: string) => SqlFrag;

/** A subquery exposing `rid` and a `score` that sorts best-first ascending. */
export interface SearchFound extends SqlFrag {
  /** The same subquery, which leaves out the matches beside the rows of each index where those are few. */
  within?(indexed: IndexedRows[]): SqlFrag;
  /** Absent where the database chooses the order it reads in by itself. */
  hits?: SearchHits;
}

export interface SearchJoin extends SearchFound {
  alias: string;
}

export interface CompiledQuery {
  where: string;
  params: unknown[];
  joins: SearchJoin[];
  /** The array fields it tests for a member, a subquery on SQLite. */
  memberTests: string[];
  /** Its `q.raw()` fragments, which may read the clock: its answer can change with nothing written. */
  raws: string[];
  /** Whether no row can meet it, whatever is stored, as with a list of no values. */
  matchesNone: boolean;
}

export interface AggregateSql extends SqlFrag {
  /** Whether it answers the same until something is written. */
  isSteady: boolean;
  /** The same numbers from an index that holds the added field; its row says in `exact` whether they are. */
  indexed?: IndexedAggregate;
  /** Whether it adds up no row, whatever is stored. */
  matchesNone?: boolean;
}

export interface IndexedAggregate extends SqlFrag {
  /** Each read of the statement by itself, beside the one it stands for. */
  reads: { sql: string; plain: string }[];
}

/** A sum of what an index holds of a field, where a stored `true` is a 1 like any other. */
export interface IndexedSum {
  sql: string;
  isOne: string;
  isTrue: string;
}

export interface CompileContext {
  joins: SearchJoin[];
  memberTests: string[];
  raws: string[];
  conjunctive: boolean;
  /** The query being compiled, whole. */
  root: DocumentQuery;
  /** Each list value gets its own placeholder, where a query binds the whole list as one. */
  writtenLists: boolean;
  /** The paths whose conditions SQLite must not choose an index by. */
  unindexed?: ReadonlySet<string>;
  /** Whether a condition every match has to meet is one no row does. */
  matchesNone: boolean;
}

/**
 * `text` for a declared string (`String`, `ID`, a string enum, a relation's id), `json` for the rest, untyped paths
 * included. SQLite reads both alike; Postgres compares them apart.
 */
export type PathKind = "text" | "json";

export interface IndexColumn {
  path: string;
  expr: string;
  isArray: boolean;
  descending?: boolean;
}

export interface CreateIndexProps {
  name: string;
  table: string;
  unique: boolean;
  columns: IndexColumn[];
  /** Build without blocking writes to a table that already holds rows. Postgres only, and never in a transaction. */
  concurrently?: boolean;
  /** A partial index's predicate, its values written in: neither dialect binds a parameter in DDL. */
  where?: string;
}

export interface DocumentChange {
  op: DocumentUpdateOperator;
  at: ModelPathRef;
  value: unknown;
  /** The model declares a list there. */
  isList?: boolean;
}

/** What the model and its indexes say of a path whose elements are asked for. */
export interface AskedList {
  /** The model declares a list there, so one value in its place is a list of that value. */
  isList?: boolean;
  /** An index answers what the list holds: on SQLite one with the whole list in it, on Postgres its GIN index. */
  isIndexed?: boolean;
}

// `applyUpdate`'s accumulator folds an update into one nested JSON expression the database applies atomically.
export interface SqlDialect {
  readonly name: "sqlite" | "postgres";
  timestampType(): string;
  docColumnType(): string;
  docColumn(): string;
  docValuePlaceholder(): string;
  extract(path: ModelPathRef, kind?: PathKind): string;
  /** The aggregate summing a stored number at `path`; a value that is not a number counts as nothing. */
  sumOf(path: ModelPathRef): string;
  /** Absent where a sum opens the documents even with the field in an index. */
  indexedSum?(path: ModelPathRef): IndexedSum;
  /** The stored number at `path`, NULL for any other value; absent where rows cannot be grouped. */
  numberOf?(path: ModelPathRef): string;
  projectExpr(path: ModelPathRef): string;
  /** The stored document as JSON, without these fields of it. */
  docWithout(fields: readonly string[]): string;
  decodeProjected(value: unknown): unknown;
  /** The stored values at `paths` as one JSON array, a missing one `null`; absent where a list always reads documents. */
  packExpr?(paths: readonly string[]): string;
  eq(path: ModelPathRef, value: unknown, kind?: PathKind): SqlFrag;
  ne(path: ModelPathRef, value: unknown, kind?: PathKind): SqlFrag;
  compare(path: ModelPathRef, op: "gt" | "gte" | "lt" | "lte", value: unknown, kind?: PathKind): SqlFrag;
  between(path: ModelPathRef, from: unknown, to: unknown, kind?: PathKind): SqlFrag;
  inList(path: ModelPathRef, values: unknown[], kind?: PathKind): SqlFrag;
  notInList(path: ModelPathRef, values: unknown[], kind?: PathKind): SqlFrag;
  exists(path: ModelPathRef): SqlFrag;
  missing(path: ModelPathRef): SqlFrag;
  empty(path: ModelPathRef, kind?: PathKind): SqlFrag;
  arrayHas(path: ModelPathRef, value: unknown, asked?: AskedList): SqlFrag;
  /** `arrayHas` of any of `values`, all plain or all objects, in one test; null where each is a test of its own. */
  arrayHasAny?(path: ModelPathRef, values: unknown[], asked?: AskedList): SqlFrag | null;
  contains(path: ModelPathRef, value: unknown): SqlFrag;
  orderTerm(expr: string, direction: 1 | -1): string;
  indexName(name: string): string;
  createIndex(props: CreateIndexProps): string;
  /**
   * Rows `{ name, valid, definition, unique }`, one per index on `table` besides its primary key; `definition` is the
   * index as the database holds it, its fields in order.
   */
  indexesOf(table: string): SqlFrag;
  /** The `definition` `indexesOf` reads back for `createIndex(props)`; absent where only the database can tell. */
  indexDefinition?(props: CreateIndexProps): string;
  applyUpdate(acc: string, op: DocumentUpdateOperator, path: ModelPathRef, value: unknown, isList?: boolean): SqlFrag;
  /**
   * The stored document with an empty object for each `null` at `parents`, outermost first; it binds nothing. Absent
   * where `applyUpdate` writes below a `null` itself.
   */
  openParents?(parents: ModelPathRef[]): string;
  /** All of `changes` applied to `start`, which binds nothing, or null where each goes into the call of the next. */
  applyUpdates?(start: string, changes: DocumentChange[]): SqlFrag | null;
  /**
   * One row's `INSERT … ON CONFLICT("id") <conflict>`, binding the id, `createdAt`, `updatedAt`, `removedAt` and
   * `_doc` before the conflict clause's own values. Each row it wrote returns `"inserted"`, true when no row held the id.
   */
  upsertRow(table: string, conflict: string): string;
  /**
   * The stored document with these top-level fields replaced (value as JSON text) and these removed. Of `missing` it
   * takes those it holds no key for, and of `filled` those that still are as in `read`, the text of the document then.
   */
  mergeDocument(
    set: [field: string, json: string][],
    removed: string[],
    missing?: [field: string, json: string][],
    filled?: { read: string; fields: [field: string, json: string][] },
  ): SqlFrag;
  affectedRows(result: unknown): number;
  /** Waits for `key` and holds it until the transaction ends; absent where a transaction keeps every other writer out. */
  lockInTransaction?(key: string): SqlFrag;
  /** Takes the rows of these ids in the order of their ids until the transaction ends; absent where that one is. */
  lockRows?(table: string, ids: string[]): SqlFrag;
}

export type QueryLeafOps = Pick<
  SqlDialect,
  | "eq"
  | "ne"
  | "compare"
  | "between"
  | "inList"
  | "notInList"
  | "exists"
  | "missing"
  | "empty"
  | "arrayHas"
  | "contains"
>;

// Defined non-enumerable on a document, so `toRow`'s rest copy and `sanitizeJson` never see it.
export const MODIFICATION_STATE = Symbol("akan.document.modificationState");

export interface ModificationState {
  isNew: boolean;
  original: Record<string, unknown>;
}
