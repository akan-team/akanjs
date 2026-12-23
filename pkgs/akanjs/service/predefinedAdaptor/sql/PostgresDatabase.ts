import { AsyncLocalStorage } from "node:async_hooks";
import type { PromiseOrObject } from "akanjs/base";
import type { ConstantModel } from "akanjs/constant";
import type { DatabaseModel, DocumentSchema, SchemaOf } from "akanjs/document";
import { baseDocumentColumns } from "akanjs/document";
import type { ReservedSql, Sql, TransactionSql } from "postgres";
import { adapt } from "../../adapt";
import { InsightQueryError } from "../../insightQueryError";
import { ScheduleAdaptorRole } from "../role.adaptor";
import { PostgresSearchEngine, RETRY_INTERVAL_KEY, RETRY_INTERVAL_MS, SearchIndex } from "../searchIndex";
import { PostgresDialect } from "./dialect/postgres";
import { DocumentStores } from "./DocumentStores";
import { PostgresAkanClient } from "./driver/postgres";
import { PostgresUrl } from "./driver/postgresUrl";
import { MetaTable } from "./MetaTable";
import { MigrationTables } from "./MigrationTables";
import { PostgresInsightSession } from "./PostgresInsightSession";
import { PostgresStatistics } from "./PostgresStatistics";
import { PostgresSteadyCounts, type SteadyAnswer } from "./PostgresSteadyCounts";
import { searchConfigOf } from "./searchConfig";
import { SqlDocumentStore } from "./SqlDocumentStore";
import { PostgresPlans } from "./statementPlans";
import { StatementProbe } from "./statementProbe";
import { TransactionScope } from "./TransactionScope";
import type {
  AfterCommitOptions,
  ConcurrentIndexBuild,
  CreateIndexProps,
  DatabaseAdaptor,
  InsightSession,
  PostgresDatabaseConfig,
  SearchConfig,
  SqliteEnv,
  TransactionContext,
} from "./types";
import { quoteIdent } from "./values";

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
  readonly #stores = new DocumentStores();
  readonly #plans = new PostgresPlans(() => this.#sql, this.#stores.byRefName);
  #transaction = new AsyncLocalStorage<TransactionContext & { client: PostgresAkanClient }>();
  readonly #meta = new MetaTable(
    () => this.getConnection(),
    (position) => `$${position}`,
  );
  readonly #steadyCounts = new PostgresSteadyCounts(async (sql, params, at, text) => {
    const [answer] = await this.#client.askFor<SteadyAnswer>({ sql, params }, text, [at, ...params]);
    return answer;
  });
  #schemaTurn: Promise<void> = Promise.resolve();
  #schema = "public";
  #insightRole: string | null = null;
  #searchIndex!: SearchIndex;

  override async onInit() {
    const { default: postgres } = await import("postgres");
    const options = { ...this.#clientOptions(), onclose: () => this.#steadyCounts.forget() };
    this.#sql = this.config.url
      ? postgres(this.config.url, { ...options, ...PostgresUrl.poolSizeOf(this.config.url) })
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
    await this.#stores.settle();
    await this.#client?.close();
  }

  getConnection() {
    return TransactionScope.live(this.#transaction)?.client ?? this.#client;
  }

  getSearchIndex() {
    return this.#searchIndex;
  }

  stores() {
    return this.#stores.all();
  }

  getStore(constant: ConstantModel, database: DatabaseModel, schema: SchemaOf) {
    return this.#stores.of(
      database.refName,
      () => new SqlDocumentStore(this, constant, database, schema as DocumentSchema, new PostgresDialect()),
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

  async readSteady<T>(sql: string, params: readonly unknown[], read: () => Promise<T>): Promise<T> {
    if (TransactionScope.live(this.#transaction)) return await read();
    return await this.#steadyCounts.read(sql, params, read);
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

  async indexesBuilt(table: string) {
    try {
      await PostgresStatistics.gather(
        () => this.getConnection(),
        (alter) => this.lockSchema(alter),
        table,
      );
    } catch (error) {
      this.logger.warn(
        `Statistics of ${table} were not set up, so a page of it may be sorted instead of read from its index: ${error instanceof Error ? error.message : error}`,
      );
    }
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
