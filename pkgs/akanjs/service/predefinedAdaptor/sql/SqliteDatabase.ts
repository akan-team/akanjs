import { Database } from "bun:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { PromiseOrObject } from "akanjs/base";
import type { ConstantModel } from "akanjs/constant";
import type { DatabaseModel, DocumentSchema, SchemaOf } from "akanjs/document";
import { adapt } from "../../adapt";
import { DirectoryNotWritableError } from "../directoryNotWritableError";
import { ScheduleAdaptorRole } from "../role.adaptor";
import { OPTIMIZE_CRON, OPTIMIZE_CRON_KEY, RETRY_INTERVAL_KEY, RETRY_INTERVAL_MS, SearchIndex } from "../searchIndex";
import { defaultSqliteFile } from "../sqlitePath";
import { SqliteDialect } from "./dialect/sqlite";
import { DocumentStores } from "./DocumentStores";
import { BunSqliteClient } from "./driver/bunSqlite";
import { MetaTable } from "./MetaTable";
import { MigrationTables } from "./MigrationTables";
import { SearchLayouts } from "./search/searchLayouts";
import { searchConfigOf } from "./searchConfig";
import { SqlDocumentStore } from "./SqlDocumentStore";
import { SqliteInsightSession } from "./SqliteInsightSession";
import { SqlitePlans } from "./statementPlans";
import { StatementProbe } from "./statementProbe";
import { SteadyCounts } from "./SteadyCounts";
import { TransactionScope } from "./TransactionScope";
import type {
  AfterCommitOptions,
  DatabaseAdaptor,
  InsightSession,
  SearchConfig,
  SqliteDatabaseConfig,
  SqliteEnv,
  TransactionContext,
} from "./types";

export class SqliteDatabase
  extends adapt("sqliteDatabase", ({ env, plug }) => ({
    scheduler: plug(ScheduleAdaptorRole),
    config: env((env: SqliteEnv) => {
      return {
        journalMode: "WAL",
        busyTimeoutMs: 5000,
        synchronous: "NORMAL",
        foreignKeys: true,
        ...env.database?.sqlite,
        // One image serves several deployments, so where the data lives is the deployment's env before the bundled one.
        filePath:
          process.env.SQLITE_DATABASE_PATH ??
          env.database?.sqlite?.filePath ??
          defaultSqliteFile("", env.workspaceRoot),
        search: searchConfigOf(env),
      } satisfies Required<
        Pick<SqliteDatabaseConfig, "filePath" | "journalMode" | "busyTimeoutMs" | "synchronous" | "foreignKeys">
      > &
        SqliteDatabaseConfig & { search: Required<SearchConfig> };
    }),
  }))
  implements DatabaseAdaptor
{
  readonly dialect = new SqliteDialect();
  static readonly #begin = StatementProbe.fixed("BEGIN IMMEDIATE");
  static readonly #commit = StatementProbe.fixed("COMMIT");
  //? 0x10000 weighs every table; no `analysis_limit`, as a sample sees only null `removedAt` and rates it selective.
  //? Bun on macOS runs the system's SQLite: before 3.46 (macOS 15 has 3.43) the flag means nothing, so all is analyzed.
  static #optimizeOf(db: Database) {
    const { version } = db.query("SELECT sqlite_version() AS version").get() as { version: string };
    return Bun.semver.order(version, "3.46.0") < 0 ? "ANALYZE" : "PRAGMA optimize = 0x10002";
  }
  #db!: Database;
  #reader: Database | null = null;
  #plans: SqlitePlans | null = null;
  #client!: BunSqliteClient;
  #steadyCounts!: SteadyCounts;
  readonly #searchLayouts = new SearchLayouts();
  readonly #stores = new DocumentStores();
  #transaction = new AsyncLocalStorage<TransactionContext>();
  readonly #meta = new MetaTable(
    () => this.#client,
    () => "?",
  );
  #searchIndex!: SearchIndex;
  // A second writer would wait on the lock synchronously and park the event loop the holder needs to commit, so other
  // contexts' writes queue behind `#open`. Their reads use `#reader` instead: a queued read would stall a transaction
  // that awaits it, and every request after that one.
  #open: TransactionContext | null = null;
  #inMemory = false;
  #committed: Uint8Array | null = null;
  #queue: Promise<void> = Promise.resolve();

  override async onInit() {
    // Resolved first: Bun on Windows fails a recursive mkdir of "." (":memory:", a bare file name) with EEXIST.
    await mkdir(path.dirname(path.resolve(this.config.filePath)), { recursive: true });
    DirectoryNotWritableError.assertFileDir(this.config.filePath);
    this.#db = new Database(this.config.filePath, { strict: true, create: true });
    const file = this.#mainFile();
    this.#inMemory = !file;
    this.#plans = new SqlitePlans(file || this.#db, this.#stores.byRefName);
    this.#client = new BunSqliteClient(
      this.#db,
      () => this.#writeTurn(),
      () => this.#readerOf(),
      !this.#inMemory,
      this.#plans,
    );
    this.#db.run(`PRAGMA journal_mode = ${this.config.journalMode ?? "WAL"}`);
    this.#db.run(`PRAGMA busy_timeout = ${this.config.busyTimeoutMs ?? 5000}`);
    this.#db.run(`PRAGMA synchronous = ${this.config.synchronous ?? "NORMAL"}`);
    this.#db.run(`PRAGMA foreign_keys = ${this.config.foreignKeys === false ? "OFF" : "ON"}`);
    if (this.config.cacheSize) this.#db.run(`PRAGMA cache_size = ${this.config.cacheSize}`);
    if (this.config.tempStore) this.#db.run(`PRAGMA temp_store = ${this.config.tempStore}`);
    this.#steadyCounts = new SteadyCounts(this.#db);
    this.#analyzeAtBoot();
    this.#reader = this.#openReader();
    this.#db.run(
      `CREATE TABLE IF NOT EXISTS "_akan_meta" ("key" TEXT PRIMARY KEY NOT NULL, "value" TEXT NOT NULL, "updatedAt" INTEGER NOT NULL)`,
    );
    for (const statement of MigrationTables.schema(this.dialect)) this.#db.run(statement);
    this.#searchIndex = new SearchIndex(this, this.config.search);
    await this.#searchIndex.ensureSchema();
    this.scheduler.registerCron(
      OPTIMIZE_CRON_KEY,
      OPTIMIZE_CRON,
      async () => {
        await this.#searchIndex.optimize();
        await this.analyze();
      },
      { wake: false },
    );
    this.scheduler.registerInterval(RETRY_INTERVAL_KEY, RETRY_INTERVAL_MS, async () => {
      await this.#searchIndex.retryPending();
    });
  }

  override async onDestroy() {
    this.scheduler.unregisterCron(OPTIMIZE_CRON_KEY);
    this.scheduler.unregisterInterval(RETRY_INTERVAL_KEY);
    await this.#stores.settle();
    this.#reader?.close();
    this.#plans?.close();
    this.#db?.run("PRAGMA wal_checkpoint(TRUNCATE)");
    await this.#client?.close();
  }

  //? A connection reloads statistics only on a schema change, so after a re-ANALYZE the reader and plan probe reopen.
  async analyze() {
    await this.transaction(() => {
      this.#db.run(SqliteDatabase.#optimizeOf(this.#db));
    });
    if (this.#inMemory) return;
    const stale = this.#reader;
    this.#reader = this.#openReader();
    stale?.close();
    this.#plans?.close();
  }

  // Statistics only steer the planner: a write lock another process holds past busy_timeout must not stop a boot.
  #analyzeAtBoot() {
    try {
      this.#db.run(SqliteDatabase.#optimizeOf(this.#db));
    } catch (error) {
      this.logger.warn(
        `SQLite statistics were not refreshed at boot: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  // Under a rollback journal a second connection reads while the writer holds only RESERVED, which spilling its dirty
  // pages mid-transaction would raise to EXCLUSIVE.
  #openReader() {
    const file = this.#mainFile();
    if (!file) return null;
    if (this.#db.query("PRAGMA journal_mode").values().at(0)?.at(0) !== "wal") this.#db.run("PRAGMA cache_spill = OFF");
    const reader = new Database(file, { readonly: true, strict: true });
    reader.run(`PRAGMA busy_timeout = ${this.config.busyTimeoutMs ?? 5000}`);
    if (this.config.cacheSize) reader.run(`PRAGMA cache_size = ${this.config.cacheSize}`);
    if (this.config.tempStore) reader.run(`PRAGMA temp_store = ${this.config.tempStore}`);
    return reader;
  }

  #mainFile() {
    const main = this.#db.query(`SELECT "file" FROM pragma_database_list WHERE "name" = 'main'`).get() as {
      file: string;
    } | null;
    return main?.file;
  }

  getConnection() {
    return this.#client;
  }

  getSearchIndex() {
    return this.#searchIndex;
  }

  searchLayout(ref: string) {
    return this.#searchLayouts.of(this.#readerOf() ?? this.#db, ref);
  }

  async openInsight(): Promise<InsightSession> {
    const file = this.#mainFile();
    if (file) return SqliteInsightSession.open(file);
    return await SqliteInsightSession.openSnapshot((this.#readerOf() ?? this.#db).serialize());
  }

  stores() {
    return this.#stores.all();
  }

  getStore(constant: ConstantModel, database: DatabaseModel, schema: SchemaOf) {
    return this.#stores.of(
      database.refName,
      () => new SqlDocumentStore(this, constant, database, schema as DocumentSchema),
    );
  }

  async getMeta(key: string) {
    return await this.#meta.get(key);
  }

  async setMeta(key: string, value: string) {
    await this.#meta.set(key, value);
  }

  async listMeta(prefix: string) {
    return await this.#meta.list(prefix);
  }

  async deleteMeta(key: string) {
    await this.#meta.delete(key);
  }

  async transaction<T>(fn: () => PromiseOrObject<T>): Promise<T> {
    if (TransactionScope.live(this.#transaction)) return await fn();
    const askedAt = performance.now();
    const previous = this.#queue;
    let release!: () => void;
    const done = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.#queue = done;
    await previous;
    const context: TransactionContext = { afterCommit: [] };
    let result: T;
    try {
      this.#keepCommitted();
      this.#open = context;
      result = await this.#transaction.run(context, async () => {
        this.#db.run("BEGIN IMMEDIATE");
        StatementProbe.sent(SqliteDatabase.#begin, [], 0, performance.now() - askedAt, 0);
        try {
          const value = await fn();
          const committedFrom = performance.now();
          this.#db.run("COMMIT");
          StatementProbe.sent(SqliteDatabase.#commit, [], performance.now() - committedFrom, 0, 0);
          return value;
        } catch (err) {
          if (this.#db.inTransaction) this.#db.run("ROLLBACK");
          throw err;
        }
      });
    } finally {
      context.closed = true;
      this.#open = null;
      this.#dropCommitted();
      release();
    }
    await TransactionScope.runAfterCommit(context);
    return result;
  }

  //? A rollback takes rows back and leaves `total_changes()` where it was, so nothing is kept from an open transaction.
  async readSteady<T>(sql: string, params: readonly unknown[], read: () => Promise<T>): Promise<T> {
    if (this.#open || this.#db.inTransaction) return await read();
    return await this.#steadyCounts.read(sql, params, read);
  }

  //? A table made in the open transaction, or a rollback journal being committed, cannot be explained from outside it.
  async readsIndexOnly(sql: string): Promise<boolean> {
    return (await this.#plans?.readsIndexOnly(sql).catch(() => false)) ?? false;
  }

  // The last transaction in line, not the open one: a waiter then runs before any transaction asked for after it.
  #writeTurn() {
    if (!this.#open || this.#transaction.getStore() === this.#open) return null;
    return this.#queue;
  }

  // A private in-memory database cannot be opened a second time, so work outside a transaction reads a copy of the
  // last commit. Serialized after the transaction's first write it would hold that write, so it is taken before BEGIN.
  #keepCommitted() {
    if (this.#inMemory) this.#committed = this.#db.serialize();
  }

  // The engine does not count the serialized bytes toward its heap, so left to the collector a dozen copies of the
  // database pile up between two of its runs; detaching the buffer frees them now.
  #dropBytes() {
    (this.#committed?.buffer as ArrayBuffer | undefined)?.transfer(0);
    this.#committed = null;
  }

  #dropCommitted() {
    if (!this.#inMemory) return;
    this.#dropBytes();
    this.#reader?.close();
    this.#reader = null;
  }

  #readerOf() {
    if (!this.#writeTurn()) return null;
    if (this.#committed) {
      this.#reader = Database.deserialize(this.#committed, { readonly: true, strict: true });
      this.#dropBytes();
    }
    return this.#reader;
  }

  async afterCommit(fn: () => PromiseOrObject<void>, options: AfterCommitOptions = {}) {
    const active = TransactionScope.live(this.#transaction);
    if (!active) return await fn();
    TransactionScope.queue(active, fn, options);
  }

  transactionKey(): object | undefined {
    return TransactionScope.live(this.#transaction);
  }

  checkpoint(mode: "PASSIVE" | "FULL" | "RESTART" | "TRUNCATE" = "TRUNCATE") {
    this.#db.run(`PRAGMA wal_checkpoint(${mode})`);
  }

  vacuum() {
    this.#db.run("VACUUM");
  }
}
