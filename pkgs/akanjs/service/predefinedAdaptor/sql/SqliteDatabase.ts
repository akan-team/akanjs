import { Database } from "bun:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { PromiseOrObject } from "akanjs/base";
import type { ConstantModel } from "akanjs/constant";
import type { DatabaseModel, DocumentSchema, SchemaOf } from "akanjs/document";
import { adapt } from "../../adapt";
import { LoopTurn } from "../../loopTurn";
import { DirectoryNotWritableError } from "../directoryNotWritableError";
import { ScheduleAdaptorRole } from "../role.adaptor";
import { OPTIMIZE_CRON, OPTIMIZE_CRON_KEY, SearchIndex } from "../searchIndex";
import { defaultSqliteFile } from "../sqlitePath";
import { SqliteDialect } from "./dialect/sqlite";
import { DocumentStores } from "./DocumentStores";
import { BunSqliteClient } from "./driver/bunSqlite";
import { SqliteFailure } from "./driver/sqliteFailure";
import { SqliteWriteLine } from "./driver/sqliteWriteLine";
import { MetaTable } from "./MetaTable";
import { MigrationTables } from "./MigrationTables";
import { SearchLayouts } from "./search/searchLayouts";
import { searchConfigOf } from "./searchConfig";
import { SqlDocumentStore } from "./SqlDocumentStore";
import { SqliteDisk } from "./SqliteDisk";
import { SqliteInsightProcesses } from "./SqliteInsightProcesses";
import { SqliteInsightSession } from "./SqliteInsightSession";
import { closeFile, isWal, mainFileOf, renameTable } from "./sqliteMain";
import type { SqliteIndex } from "./SqliteSampler";
import { SqliteStatistics } from "./SqliteStatistics";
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
  //? What a long run still writes is lost past it, and a run without end takes this much of the 30 s a stop may last,
  //? or of the 3 s under `akan start`, which stops at every save.
  static readonly #closeWaitMs = process.env.AKAN_COMMAND_TYPE === "start" ? 1000 : 10_000;
  #db!: Database;
  #reader: Database | null = null;
  #isReaderBehind = false;
  #plans: SqlitePlans | null = null;
  #client!: BunSqliteClient;
  #steadyCounts!: SteadyCounts;
  readonly #searchLayouts = new SearchLayouts();
  readonly #stores = new DocumentStores();
  readonly #statistics = new SqliteStatistics();
  #insights = new SqliteInsightProcesses();
  #transaction = new AsyncLocalStorage<TransactionContext>();
  readonly #meta = new MetaTable(
    () => this.#client,
    () => "?",
    "BINARY",
  );
  #searchIndex!: SearchIndex;
  // A transaction and a write that waits for another process's lock hold the line, and other contexts' writes queue
  // behind them. Their reads use `#reader` instead: a queued read would stall a transaction that awaits it, and every
  // request after that one.
  #line!: SqliteWriteLine;
  #inMemory = false;
  #committed: Uint8Array | null = null;

  override async onInit() {
    // Resolved first: Bun on Windows fails a recursive mkdir of "." (":memory:", a bare file name) with EEXIST.
    await mkdir(path.dirname(path.resolve(this.config.filePath)), { recursive: true });
    DirectoryNotWritableError.assertFileDir(this.config.filePath);
    this.#line = new SqliteWriteLine({
      patienceMs: this.config.busyTimeoutMs ?? 5000,
      onLongWait: (waitedMs) =>
        this.logger.warn(
          `Another process has been writing to ${this.config.filePath} for ${Math.round(waitedMs / 1000)} s; what this one has to write waits until it is done`,
        ),
    });
    await this.preparing(async () => {
      await this.#open();
      this.#searchIndex = new SearchIndex(this, this.config.search);
      await this.#searchIndex.ensureSchema();
    });
    this.scheduler.registerCron(
      OPTIMIZE_CRON_KEY,
      OPTIMIZE_CRON,
      async () => {
        await this.#searchIndex.optimize();
        await this.analyze();
      },
      { wake: false },
    );
    this.scheduler.registerInterval(SqliteStatistics.intervalKey, SqliteStatistics.intervalMs, async () => {
      await this.#gather(await this.#readInTurn((db) => this.#statistics.filledOf(db)));
    });
  }

  async #open() {
    const db = new Database(this.config.filePath, { strict: true, create: true });
    this.#db = db;
    const file = await this.#line.outwaitRead(() => mainFileOf(this.#db));
    this.#inMemory = !file;
    this.#plans = new SqlitePlans(file || db, this.#stores.byRefName);
    this.#client = new BunSqliteClient(
      db,
      this.#line,
      () => this.#transaction.getStore(),
      () => this.#readerOf(),
      !this.#inMemory,
      this.#plans,
    );
    for (const statement of [
      `PRAGMA journal_mode = ${this.config.journalMode ?? "WAL"}`,
      `PRAGMA synchronous = ${this.config.synchronous ?? "NORMAL"}`,
      `PRAGMA foreign_keys = ${this.config.foreignKeys === false ? "OFF" : "ON"}`,
      ...(this.config.cacheSize ? [`PRAGMA cache_size = ${this.config.cacheSize}`] : []),
      ...(this.config.tempStore ? [`PRAGMA temp_store = ${this.config.tempStore}`] : []),
      `CREATE TABLE IF NOT EXISTS "_akan_meta" ("key" TEXT PRIMARY KEY NOT NULL, "value" TEXT NOT NULL, "updatedAt" INTEGER NOT NULL)`,
      ...MigrationTables.schema(this.dialect),
    ])
      await this.#client.execute(statement);
    this.#steadyCounts = new SteadyCounts(db);
    await this.#analyzeAtBoot();
    this.#reader = await this.#line.outwaitRead(() => this.#openReader());
    if (file && !isWal(this.#db))
      this.#insights = new SqliteInsightProcesses({ writePatienceMs: this.config.busyTimeoutMs ?? 5000 });
  }

  override async onDestroy() {
    this.scheduler.unregisterCron(OPTIMIZE_CRON_KEY);
    this.scheduler.unregisterInterval(SqliteStatistics.intervalKey);
    await this.#insights.stop();
    await this.#searchIndex?.close();
    await this.#stores.settle();
    await LoopTurn.quiet(SqliteDatabase.#closeWaitMs, () => !!this.#line?.turn());
    this.#reader?.close();
    this.#plans?.close();
    if (this.#db) closeFile(this.#db, this.logger);
  }

  async analyze() {
    await this.#gather(await this.#readInTurn((db) => this.#statistics.dueOf(db)));
    await this.#assume(await this.#readInTurn((db) => this.#statistics.untoldOf(db)));
  }

  async indexesBuilt(table: string) {
    try {
      await this.#assume(await this.#readInTurn((db) => this.#statistics.untoldOf(db, table)));
      if (await this.#readInTurn((db) => this.#statistics.isMissing(db, table))) await this.#gather([table]);
    } catch (error) {
      this.#warnUngathered(error);
    }
  }

  async #assume(untold: SqliteIndex[]) {
    if (!untold.length) return;
    await this.#line.outwait(() => this.#statistics.assume(this.#db, untold), this.#wait());
    await this.afterCommit(() => {
      this.#isReaderBehind = !this.#inMemory;
    });
  }

  async #gather(tables: string[]) {
    if (!tables.length) return;
    const gathered = await this.#statistics.gather(tables, (read) => this.#readInTurn(read));
    await this.transaction(() => {
      this.#statistics.write(this.#db, gathered);
    });
    await this.afterCommit(() => this.#reloadStatistics());
  }

  async #readInTurn<T>(read: (db: Database) => T): Promise<T> {
    const turn = LoopTurn.before("read", () => !!TransactionScope.live(this.#transaction));
    if (turn) await turn;
    return await this.#line.outwaitRead(() => read(this.#db));
  }

  liveShareOf(table: string) {
    return this.#statistics.liveShareOf(table);
  }

  //? A connection reloads statistics only on a schema change, so after a re-ANALYZE the reader and plan probe reopen.
  async #reloadStatistics() {
    if (this.#inMemory) return;
    const fresh = await this.#line.outwaitRead(() => this.#openReader());
    this.#takeReader(fresh);
  }

  #takeReader(fresh: Database | null) {
    this.#isReaderBehind = false;
    this.#reader?.close();
    this.#reader = fresh;
    this.#plans?.forget();
  }

  async #analyzeAtBoot() {
    const wait = { askedAt: performance.now(), patienceMs: this.config.busyTimeoutMs ?? 5000 };
    try {
      const due = await this.#readInTurn((db) => this.#statistics.dueOf(db));
      const gathered = await this.#statistics.gather(due, (read) => this.#readInTurn(read));
      await this.#line.outwait(() => {
        if (due.length) this.#statistics.write(this.#db, gathered);
        else this.#statistics.recall(this.#db);
        this.#statistics.assume(this.#db, this.#statistics.untoldOf(this.#db));
      }, wait);
    } catch (error) {
      this.#warnUngathered(error);
    }
  }

  // Statistics only steer the planner: a write lock another process holds past `busyTimeoutMs` must not stop a boot.
  #warnUngathered(error: unknown) {
    this.logger.warn(`SQLite statistics were not refreshed at boot: ${error instanceof Error ? error.message : error}`);
  }

  // Under a rollback journal a second connection reads while the writer holds only RESERVED, which spilling its dirty
  // pages mid-transaction would raise to EXCLUSIVE.
  #openReader() {
    const file = mainFileOf(this.#db);
    if (!file) return null;
    if (!isWal(this.#db)) this.#db.run("PRAGMA cache_spill = OFF");
    const reader = new Database(file, { readonly: true, strict: true });
    if (this.config.cacheSize) reader.run(`PRAGMA cache_size = ${this.config.cacheSize}`);
    if (this.config.tempStore) reader.run(`PRAGMA temp_store = ${this.config.tempStore}`);
    return reader;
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
    const file = mainFileOf(this.#db);
    if (file) return SqliteInsightSession.open(file, this.#insights);
    return await SqliteInsightSession.openSnapshot((this.#readerOf() ?? this.#db).serialize(), this.#insights);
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
    const turn = LoopTurn.before("write");
    if (turn) await turn;
    const askedAt = performance.now();
    const { value, context } = await this.#line.givingWay(async () => await this.#transact(fn, askedAt));
    await TransactionScope.runAfterCommit(context);
    return value;
  }

  async #transact<T>(fn: () => PromiseOrObject<T>, askedAt: number) {
    const context: TransactionContext = { afterCommit: [] };
    const value = await this.#line.hold(context, async () => {
      this.#keepCommitted();
      try {
        return await this.#transaction.run(context, async () => {
          const begin = () => this.#db.run("BEGIN IMMEDIATE");
          const begun = this.#line.run(begin, { owner: context, askedAt, mayGiveWay: true });
          if (begun) await begun;
          StatementProbe.sent(SqliteDatabase.#begin, [], 0, performance.now() - askedAt, 0);
          try {
            const value = await fn();
            if (context.failure) throw context.failure;
            const committedFrom = performance.now();
            const committed = this.#line.run(() => this.#db.run("COMMIT"), { owner: context, askedAt: committedFrom });
            if (committed) await committed;
            StatementProbe.sent(SqliteDatabase.#commit, [], performance.now() - committedFrom, 0, 0);
            return value;
          } catch (err) {
            if (this.#db.inTransaction) this.#db.run("ROLLBACK");
            throw SqliteFailure.of(err);
          }
        });
      } finally {
        context.closed = true;
        this.#dropCommitted();
      }
    });
    return { value, context };
  }

  async lockSchema<T>(fn: () => Promise<T>): Promise<T> {
    return this.#inMemory ? await fn() : await this.transaction(fn);
  }

  async preparing<T>(run: () => Promise<T>): Promise<T> {
    return await this.#line.preparing(run);
  }

  async patiently<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
    return await this.#line.patiently(signal, run);
  }

  disk() {
    return SqliteDisk.of(this.#db);
  }

  async renameTable(from: string, to: string) {
    await this.#line.outwait(() => renameTable(this.#db, from, to), this.#wait());
  }

  //? A rollback takes rows back and leaves `total_changes()` where it was, so nothing is kept from an open transaction.
  async readSteady<T>(sql: string, params: readonly unknown[], read: () => Promise<T>): Promise<T> {
    const turn = LoopTurn.before("read");
    if (turn) await turn;
    if (this.#line.turn() || this.#db.inTransaction) return await read();
    try {
      return await this.#steadyCounts.read(sql, params, read);
    } catch (error) {
      if (!SqliteWriteLine.isLocked(error)) throw error;
      return await read();
    }
  }

  //? A table made in the open transaction, or a rollback journal being committed, cannot be explained from outside it.
  async readsIndexOnly(sql: string): Promise<boolean> {
    return (await this.#plans?.readsIndexOnly(sql).catch(() => false)) ?? false;
  }

  async narrowsByIndex(sql: string, terms?: number): Promise<boolean> {
    return (await this.#plans?.narrowsByIndex(sql, terms).catch(() => false)) ?? false;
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
    if (!this.#line.turn(this.#transaction.getStore())) return null;
    if (this.#committed) {
      this.#reader = Database.deserialize(this.#committed, { readonly: true, strict: true });
      this.#dropBytes();
    }
    if (this.#isReaderBehind) this.#takeReader(this.#openReader());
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

  async vacuum() {
    await this.#line.outwait(() => this.#db.run("VACUUM"), this.#wait());
  }

  //? Named by the transaction it is asked in: queued behind that one, it would wait for what waits for it.
  #wait() {
    return { owner: TransactionScope.live(this.#transaction), askedAt: performance.now() };
  }
}
