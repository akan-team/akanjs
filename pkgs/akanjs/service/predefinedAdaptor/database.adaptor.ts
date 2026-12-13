import { Database } from "bun:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { PromiseOrObject } from "akanjs/base";
import type { ConstantModel } from "akanjs/constant";
import type { DatabaseModel, DocumentSchema, SchemaOf } from "akanjs/document";
import { baseDocumentColumns } from "akanjs/document";
import type { ReservedSql, Sql, TransactionSql } from "postgres";
import { adapt } from "../adapt";
import { InsightQueryError } from "../insightQueryError";
import { DirectoryNotWritableError } from "./directoryNotWritableError";
import { ScheduleAdaptorRole } from "./role.adaptor";
import {
  DEFAULT_SEARCH_MAX_LENGTH,
  DEFAULT_SEARCH_MAX_TERMS,
  DEFAULT_TOKENIZER,
  OPTIMIZE_CRON,
  OPTIMIZE_CRON_KEY,
  PostgresSearchEngine,
  parseSearchEnabled,
  RETRY_INTERVAL_KEY,
  RETRY_INTERVAL_MS,
  SearchIndex,
} from "./searchIndex";
import { PostgresDialect } from "./sql/dialect/postgres";
import { SqliteDialect } from "./sql/dialect/sqlite";
import { BunSqliteClient } from "./sql/driver/bunSqlite";
import { PostgresAkanClient } from "./sql/driver/postgres";
import { MigrationTables } from "./sql/MigrationTables";
import { PendingStoreEnsures } from "./sql/PendingStoreEnsures";
import { PostgresInsightSession } from "./sql/PostgresInsightSession";
import { SqlDocumentStore } from "./sql/SqlDocumentStore";
import { SqliteInsightSession } from "./sql/SqliteInsightSession";
import { PostgresPlans, SqlitePlans } from "./sql/statementPlans";
import { StatementProbe } from "./sql/statementProbe";
import { TransactionScope } from "./sql/TransactionScope";
import type {
  AfterCommitOptions,
  ConcurrentIndexBuild,
  CreateIndexProps,
  DatabaseAdaptor,
  InsightSession,
  PostgresDatabaseConfig,
  SearchConfig,
  SqliteDatabaseConfig,
  SqliteEnv,
  TransactionContext,
} from "./sql/types";
import { quoteIdent } from "./sql/values";
import { defaultSqliteFile } from "./sqlitePath";

export { PostgresDialect } from "./sql/dialect/postgres";
export { SqliteDialect } from "./sql/dialect/sqlite";
export { type MigrationLedgerTable, MigrationTables } from "./sql/MigrationTables";
export {
  RawDocumentTable,
  type RawFilter,
  type RawFilterOperators,
  type RawFindOptions,
} from "./sql/RawDocumentTable";
export { SqlDocumentStore } from "./sql/SqlDocumentStore";
export { StatementFingerprint, type StatementShape, type StatementVerb } from "./sql/statementFingerprint";
export {
  type SentStatement,
  type StatementCall,
  type StatementPlanner,
  StatementProbe,
  type StatementSink,
  type StatementSite,
} from "./sql/statementProbe";
export type {
  AfterCommitOptions,
  AkanSqlClient,
  AkanSqlStatement,
  DatabaseAdaptor,
  DatabaseConfig,
  DocumentDatabaseOwner,
  DocumentStore,
  DocumentWriteListener,
  InsightSession,
  PostgresDatabaseConfig,
  PrunedIndex,
  SearchConfig,
  SqlDialect,
  SqliteDatabaseConfig,
  SqlResultRows,
  TransferRow,
  UndeclaredIndex,
  UpsertByIdOptions,
} from "./sql/types";
export { descriptorHash, stableJson } from "./sql/values";

const searchConfigOf = (env: SqliteEnv): Required<SearchConfig> => ({
  enabled: env.database?.search?.enabled ?? parseSearchEnabled(process.env.AKAN_SEARCH_ENABLED),
  tokenizer: env.database?.search?.tokenizer ?? process.env.AKAN_SEARCH_TOKENIZER ?? DEFAULT_TOKENIZER,
  maxTerms: env.database?.search?.maxTerms ?? DEFAULT_SEARCH_MAX_TERMS,
  maxLength: env.database?.search?.maxLength ?? DEFAULT_SEARCH_MAX_LENGTH,
});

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
  #db!: Database;
  #reader: Database | null = null;
  #plans: SqlitePlans | null = null;
  #client!: BunSqliteClient;
  #stores = new Map<string, SqlDocumentStore>();
  #transaction = new AsyncLocalStorage<TransactionContext>();
  #ensures = new PendingStoreEnsures();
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
    this.#plans = file ? new SqlitePlans(file, this.#stores) : null;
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
    await this.#ensures.settle();
    this.#reader?.close();
    this.#plans?.close();
    this.#db?.run("PRAGMA wal_checkpoint(TRUNCATE)");
    await this.#client?.close();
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

  async openInsight(): Promise<InsightSession> {
    const file = this.#mainFile();
    if (file) return SqliteInsightSession.open(file);
    return await SqliteInsightSession.openSnapshot((this.#readerOf() ?? this.#db).serialize());
  }

  stores() {
    return [...this.#stores.values()];
  }

  getStore(constant: ConstantModel, database: DatabaseModel, schema: SchemaOf) {
    const existing = this.#stores.get(database.refName);
    if (existing) return existing;
    const store = new SqlDocumentStore(this, constant, database, schema as DocumentSchema);
    this.#stores.set(database.refName, store);
    this.#ensures.track(store.ensure());
    return store;
  }

  async getMeta(key: string) {
    const row = await this.#client
      .prepare(`SELECT "value" FROM "_akan_meta" WHERE "key" = ?`)
      .get<{ value: string }>(key);
    return row?.value;
  }

  async setMeta(key: string, value: string) {
    await this.#client
      .prepare(
        `INSERT INTO "_akan_meta" ("key", "value", "updatedAt") VALUES (?, ?, ?) ON CONFLICT("key") DO UPDATE SET "value" = excluded."value", "updatedAt" = excluded."updatedAt"`,
      )
      .run(key, value, Date.now());
  }

  async listMeta(prefix: string) {
    return await this.#client
      .prepare(`SELECT "key", "value" FROM "_akan_meta" WHERE substr("key", 1, ?) = ?`)
      .all<{ key: string; value: string }>(prefix.length, prefix);
  }

  async deleteMeta(key: string) {
    await this.#client.prepare(`DELETE FROM "_akan_meta" WHERE "key" = ?`).run(key);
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

export class PostgresDatabase
  extends adapt("postgresDatabase", ({ env, plug }) => ({
    scheduler: plug(ScheduleAdaptorRole),
    config: env((env: SqliteEnv) => {
      return {
        // One image serves several deployments, so where the data lives is the deployment's env before the bundled one.
        url: process.env.POSTGRES_URL ?? process.env.POSTGRES_URI ?? env.database?.postgres?.url,
        host: process.env.POSTGRES_HOST ?? env.database?.postgres?.host ?? "localhost",
        port: process.env.POSTGRES_PORT ? Number(process.env.POSTGRES_PORT) : (env.database?.postgres?.port ?? 5432),
        database:
          process.env.POSTGRES_DATABASE ?? process.env.POSTGRES_DB ?? env.database?.postgres?.database ?? "akan",
        user: process.env.POSTGRES_USER ?? env.database?.postgres?.user ?? "akan",
        password: process.env.POSTGRES_PASSWORD ?? env.database?.postgres?.password ?? "akan",
        insightUrl: process.env.POSTGRES_INSIGHT_URL ?? env.database?.postgres?.insightUrl,
        search: searchConfigOf(env),
      } satisfies PostgresDatabaseConfig & { search: Required<SearchConfig> };
    }),
  }))
  implements DatabaseAdaptor
{
  readonly dialect = new PostgresDialect();
  static readonly #begin = StatementProbe.fixed("BEGIN");
  static readonly #commit = StatementProbe.fixed("COMMIT");
  #sql!: Sql;
  #client!: PostgresAkanClient;
  #stores = new Map<string, SqlDocumentStore>();
  readonly #plans = new PostgresPlans(() => this.#sql, this.#stores);
  #transaction = new AsyncLocalStorage<TransactionContext & { client: PostgresAkanClient }>();
  #ensures = new PendingStoreEnsures();
  #schemaTurn: Promise<void> = Promise.resolve();
  #schema = "public";
  #insightRole: string | null = null;
  #searchIndex!: SearchIndex;

  override async onInit() {
    const { default: postgres } = await import("postgres");
    const options = this.#clientOptions();
    this.#sql = this.config.url
      ? postgres(this.config.url, options)
      : postgres({
          host: this.config.host,
          port: this.config.port,
          database: this.config.database,
          username: this.config.user,
          password: this.config.password,
          ...options,
        });
    this.#client = new PostgresAkanClient(this.#sql, this.#plans);
    this.#schema =
      (await this.#client.prepare(`SELECT current_schema() AS "schema"`).get<{ schema: string | null }>())?.schema ??
      this.#schema;
    this.#insightRole = await this.#resolveInsightRole();
    await this.lockSchema(async () => {
      await this.getConnection().execute(
        `CREATE TABLE IF NOT EXISTS "_akan_meta" ("key" TEXT PRIMARY KEY NOT NULL, "value" TEXT NOT NULL, "updatedAt" BIGINT NOT NULL)`,
      );
      for (const statement of MigrationTables.schema(this.dialect)) await this.getConnection().execute(statement);
      await this.getConnection().execute(PostgresDialect.schemaSetup());
      await this.#grantInsightSchema();
    });
    this.#searchIndex = new SearchIndex(
      this,
      this.config.search,
      new PostgresSearchEngine(this, { tokenizer: this.config.search.tokenizer, schema: this.#schema }),
    );
    await this.#searchIndex.ensureSchema();
    this.scheduler.registerInterval(RETRY_INTERVAL_KEY, RETRY_INTERVAL_MS, async () => {
      await this.#searchIndex.retryPending();
    });
  }

  // Pool size, SSL and timeouts ride the URL's query string, which postgres.js reads itself; it hands int8 back as a
  // string. jsonb stays text: a document diffs a save against its read row, which a shared parsed object would change.
  #clientOptions() {
    return {
      types: {
        jsonb: {
          to: 3802,
          from: [3802],
          serialize: (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value)),
          parse: (raw: string) => raw,
        },
        bigint: {
          to: 20,
          from: [20],
          serialize: (value: number) => String(value),
          parse: (raw: string) => Number(raw),
        },
        numeric: {
          to: 1700,
          from: [1700],
          serialize: (value: number) => String(value),
          parse: (raw: string) => Number(raw),
        },
      },
      onnotice: (notice: { message?: string }) => this.logger.debug(`postgres: ${notice.message ?? ""}`),
    };
  }

  async #resolveInsightRole() {
    if (!this.config.insightUrl) return null;
    let role: string;
    try {
      role = decodeURIComponent(new URL(this.config.insightUrl).username);
    } catch {
      role = "";
    }
    if (!role) {
      this.logger.warn("POSTGRES_INSIGHT_URL names no user; no table grants it anything, so insight queries fail");
      return null;
    }
    const found = await this.#client.prepare(`SELECT 1 AS "found" FROM pg_roles WHERE rolname = $1`).get(role);
    if (!found) this.logger.warn(`POSTGRES_INSIGHT_URL names role "${role}", which does not exist`);
    return found ? role : null;
  }

  // Concurrent GRANTs on one object fail with "tuple concurrently updated": both run under the schema lock, if missing.
  async #grantInsightSchema() {
    if (!this.#insightRole) return;
    const schema = await this.getConnection()
      .prepare(
        `SELECT has_schema_privilege($1, n.oid, 'USAGE') AS "granted", pg_has_role(current_user, n.nspowner, 'USAGE') AS "owned" FROM pg_namespace n WHERE n.nspname = $2`,
      )
      .get<{ granted: boolean; owned: boolean }>(this.#insightRole, this.#schema);
    if (!schema || schema.granted) return;
    if (!schema.owned) {
      this.logger.warn(
        `Insight role "${this.#insightRole}" has no USAGE on schema "${this.#schema}", and this role cannot grant it`,
      );
      return;
    }
    await this.getConnection().execute(
      `GRANT USAGE ON SCHEMA ${quoteIdent(this.#schema)} TO ${quoteIdent(this.#insightRole)}`,
    );
  }

  async grantInsight(table: string) {
    if (!this.#insightRole) return;
    const columns = [...baseDocumentColumns];
    const granted = await this.getConnection()
      .prepare(
        `SELECT bool_and(has_column_privilege($1, to_regclass($2), c, 'SELECT')) AS "granted" FROM unnest($3::text[]) AS c`,
      )
      .get<{ granted: boolean | null }>(this.#insightRole, quoteIdent(table), columns);
    if (granted?.granted) return;
    await this.getConnection().execute(
      `GRANT SELECT (${columns.map(quoteIdent).join(", ")}) ON ${quoteIdent(table)} TO ${quoteIdent(this.#insightRole)}`,
    );
  }

  async openInsight(): Promise<InsightSession> {
    if (!this.config.insightUrl)
      throw new InsightQueryError(
        "insightUnavailable",
        "An insight query on Postgres reads as a login role that can read base columns and nothing else. Create one (`CREATE ROLE <name> LOGIN PASSWORD '…'`, with no other role granted to it) and set POSTGRES_INSIGHT_URL to log in as it; each model table grants it its base columns at boot.",
      );
    return await PostgresInsightSession.open({
      url: this.config.insightUrl,
      schema: this.#schema,
      options: this.#clientOptions(),
    });
  }

  override async onDestroy() {
    this.scheduler.unregisterInterval(RETRY_INTERVAL_KEY);
    await this.#ensures.settle();
    await this.#client?.close();
  }

  getConnection() {
    return TransactionScope.live(this.#transaction)?.client ?? this.#client;
  }

  getSearchIndex() {
    return this.#searchIndex;
  }

  stores() {
    return [...this.#stores.values()];
  }

  getStore(constant: ConstantModel, database: DatabaseModel, schema: SchemaOf) {
    const existing = this.#stores.get(database.refName);
    if (existing) return existing;
    const store = new SqlDocumentStore(this, constant, database, schema as DocumentSchema, new PostgresDialect());
    this.#stores.set(database.refName, store);
    this.#ensures.track(store.ensure());
    return store;
  }

  async getMeta(key: string) {
    return (
      await this.getConnection()
        .prepare(`SELECT "value" FROM "_akan_meta" WHERE "key" = $1`)
        .get<{ value: string }>(key)
    )?.value;
  }

  async setMeta(key: string, value: string) {
    await this.getConnection()
      .prepare(
        `INSERT INTO "_akan_meta" ("key", "value", "updatedAt") VALUES ($1, $2, $3) ON CONFLICT("key") DO UPDATE SET "value" = excluded."value", "updatedAt" = excluded."updatedAt"`,
      )
      .run(key, value, Date.now());
  }

  async listMeta(prefix: string) {
    return await this.getConnection()
      .prepare(`SELECT "key", "value" FROM "_akan_meta" WHERE substr("key", 1, $1) = $2`)
      .all<{ key: string; value: string }>(prefix.length, prefix);
  }

  async deleteMeta(key: string) {
    await this.getConnection().prepare(`DELETE FROM "_akan_meta" WHERE "key" = $1`).run(key);
  }

  // `BEGIN` through the pool stays open on whichever connection ran it; `begin()` reserves one for the transaction.
  async transaction<T>(fn: () => PromiseOrObject<T>): Promise<T> {
    if (TransactionScope.live(this.#transaction)) return await fn();
    const context: TransactionContext = { afterCommit: [] };
    const askedAt = performance.now();
    let result: T;
    let committedFrom = 0;
    try {
      result = (await this.#sql.begin(async (transaction) => {
        StatementProbe.sent(PostgresDatabase.#begin, [], 0, performance.now() - askedAt, 0);
        const value = await this.#transaction.run(
          Object.assign(context, { client: new PostgresAkanClient(transaction, this.#plans) }),
          async () => await fn(),
        );
        committedFrom = performance.now();
        return value;
      })) as T;
      StatementProbe.sent(PostgresDatabase.#commit, [], performance.now() - committedFrom, 0, 0);
    } finally {
      context.closed = true;
    }
    await TransactionScope.runAfterCommit(context);
    return result;
  }

  async afterCommit(fn: () => PromiseOrObject<void>, options: AfterCommitOptions = {}) {
    const active = TransactionScope.live(this.#transaction);
    if (!active) return await fn();
    TransactionScope.queue(active, fn, options);
  }

  transactionKey(): object | undefined {
    return TransactionScope.live(this.#transaction);
  }

  // One at a time in-process, and across processes through an advisory lock the transaction releases.
  async lockSchema<T>(fn: () => Promise<T>): Promise<T> {
    const turn = this.#schemaTurn.then(
      async () =>
        await this.transaction(async () => {
          await this.getConnection().execute(
            `SELECT pg_advisory_xact_lock(hashtext('akan:schema:' || current_schema()))`,
          );
          return await fn();
        }),
    );
    this.#schemaTurn = turn.then(
      () => undefined,
      () => undefined,
    );
    return await turn;
  }

  async hasTable(table: string) {
    const row = await this.getConnection()
      .prepare(`SELECT to_regclass($1) IS NOT NULL AS "exists"`)
      .get<{ exists: boolean }>(quoteIdent(table));
    return !!row?.exists;
  }

  async hasValidIndex(name: string) {
    const row = await this.getConnection()
      .prepare(`SELECT indisvalid AS "valid" FROM pg_index WHERE indexrelid = to_regclass($1)`)
      .get<{ valid: boolean }>(quoteIdent(name));
    return !!row?.valid;
  }

  // Built on an empty copy of the table under a savepoint: a failed statement would abort the schema transaction.
  async indexDefinitions(table: string, indexes: Omit<CreateIndexProps, "name">[]) {
    const probe = "_akan_index_probe";
    try {
      return await this.transaction(
        async () =>
          await (this.getConnection().client as TransactionSql).savepoint(async (savepoint) => {
            const client = new PostgresAkanClient(savepoint);
            await client.execute(`CREATE TEMP TABLE ${quoteIdent(probe)} (LIKE ${quoteIdent(table)})`);
            for (const [idx, index] of indexes.entries())
              await client.execute(this.dialect.createIndex({ ...index, name: `${probe}_${idx}`, table: probe }));
            const { sql, params } = this.dialect.indexesOf(probe);
            const rows = await client.prepare(sql).all<{ name: string; definition: string }>(...params);
            await client.execute(`DROP TABLE ${quoteIdent(probe)}`);
            const definitions = new Map(rows.map(({ name, definition }) => [name, definition]));
            return indexes.map((_, idx) => definitions.get(`${probe}_${idx}`));
          }),
      );
    } catch (error) {
      this.logger.warn(
        `Could not compare the indexes on ${table} with its declared ones, so none of them is taken for a declared index: ${error instanceof Error ? error.message : String(error)}`,
      );
      return indexes.map(() => undefined);
    }
  }

  // `CREATE INDEX` blocks writes; `CONCURRENTLY` cannot run in a transaction, and a failed build leaves an invalid
  // index `IF NOT EXISTS` keeps.
  async buildIndexConcurrently({ name, next, create, replace }: ConcurrentIndexBuild) {
    await this.#underIndexLock(name, async (reserved) => {
      const valid = async (index: string) =>
        (
          await reserved.unsafe(`SELECT indisvalid AS "valid" FROM pg_index WHERE indexrelid = to_regclass($1)`, [
            quoteIdent(index),
          ])
        ).at(0)?.valid as boolean | undefined;
      if (!replace) {
        const state = await valid(name);
        if (state) return;
        if (state === false) await reserved.unsafe(`DROP INDEX CONCURRENTLY IF EXISTS ${quoteIdent(name)}`);
        await reserved.unsafe(create(name));
        return;
      }
      // Built beside the old one and swapped in, so the rows refusing the new definition leaves the old in place.
      await reserved.unsafe(`DROP INDEX CONCURRENTLY IF EXISTS ${quoteIdent(next)}`);
      try {
        await reserved.unsafe(create(next));
      } catch (error) {
        await reserved.unsafe(`DROP INDEX CONCURRENTLY IF EXISTS ${quoteIdent(next)}`);
        throw error;
      }
      await reserved.unsafe(
        `DROP INDEX IF EXISTS ${quoteIdent(name)}; ALTER INDEX ${quoteIdent(next)} RENAME TO ${quoteIdent(name)}`,
      );
    });
    StatementProbe.schemaChanged();
  }

  async dropIndexConcurrently(name: string) {
    await this.#underIndexLock(name, async (reserved) => {
      await reserved.unsafe(`DROP INDEX CONCURRENTLY IF EXISTS ${quoteIdent(name)}`);
    });
    StatementProbe.schemaChanged();
  }

  // A per-index session lock replaces the schema lock, which would stall other schemas.
  async #underIndexLock(name: string, fn: (reserved: ReservedSql) => Promise<void>) {
    const reserved = await this.#sql.reserve();
    const key = `akan:index:${name}`;
    try {
      await reserved.unsafe(`SELECT pg_advisory_lock(hashtext(current_schema() || $1))`, [key]);
      try {
        await fn(reserved);
      } finally {
        await reserved.unsafe(`SELECT pg_advisory_unlock(hashtext(current_schema() || $1))`, [key]);
      }
    } finally {
      reserved.release();
    }
  }
}
