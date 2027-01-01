import { AsyncLocalStorage } from "node:async_hooks";
import type { PromiseOrObject } from "akanjs/base";
import type { ConstantModel } from "akanjs/constant";
import type { DatabaseModel, DocumentSchema, SchemaOf } from "akanjs/document";
import { baseDocumentColumns } from "akanjs/document";
import type { Sql, TransactionSql } from "postgres";
import { adapt } from "../../adapt";
import { InsightQueryError } from "../../insightQueryError";
import { OutlivingWork } from "../../outlivingWork";
import { DatabaseAddress } from "../databaseAddress";
import { DatabaseAway } from "../databaseAway";
import { ScheduleAdaptorRole } from "../role.adaptor";
import { PostgresSearchEngine, SearchIndex } from "../searchIndex";
import { BulkWrites } from "./BulkWrites";
import { PostgresDialect } from "./dialect/postgres";
import { DocumentStores } from "./DocumentStores";
import { PostgresAkanClient, type PostgresSessionLink } from "./driver/postgres";
import { PostgresPool } from "./driver/postgresPool";
import { PostgresReach } from "./driver/postgresReach";
import { PostgresUrl } from "./driver/postgresUrl";
import { HeldWrites } from "./HeldWrites";
import { MetaTable } from "./MetaTable";
import { MigrationTables } from "./MigrationTables";
import { PostgresIndexLock } from "./PostgresIndexLock";
import { PostgresInsightSession } from "./PostgresInsightSession";
import { PostgresStatistics } from "./PostgresStatistics";
import { PostgresSteadyCounts, type SteadyAnswer } from "./PostgresSteadyCounts";
import { type PostgresSend, PostgresTransaction } from "./PostgresTransaction";
import { searchConfigOf } from "./searchConfig";
import { SqlDocumentStore } from "./SqlDocumentStore";
import { PostgresPlans } from "./statementPlans";
import { StatementProbe } from "./statementProbe";
import { TransactionScope } from "./TransactionScope";
import type {
  AfterCommitOptions,
  AkanSqlClient,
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
        hangTimeoutMs: env.database?.postgres?.hangTimeoutMs ?? 15_000,
        poolerTimeoutMs: env.database?.postgres?.poolerTimeoutMs ?? 60_000,
        search: searchConfigOf(env),
      } satisfies PostgresDatabaseConfig & { search: Required<SearchConfig> };
    }),
  }))
  implements DatabaseAdaptor
{
  static readonly #probe = "_akan_index_probe";
  readonly dialect = new PostgresDialect();
  #pool!: PostgresPool;
  #client!: PostgresAkanClient;
  readonly #stores = new DocumentStores();
  readonly #plans = new PostgresPlans(() => this.#pool, this.#stores.byRefName);
  #transaction = new AsyncLocalStorage<TransactionContext & { client: PostgresAkanClient }>();
  readonly #statistics = new PostgresStatistics({
    owner: this,
    onFailed: (table, error) => this.#warnUncounted(table, error),
  });
  readonly #meta = new MetaTable(
    () => this.getConnection(),
    (position) => `$${position}`,
    "C",
  );
  readonly #steadyCounts = new PostgresSteadyCounts(async (sql, params, at, text) => {
    const [answer] = await this.#client.askFor<SteadyAnswer>({ sql, params }, text, [at, ...params]);
    return answer;
  });
  readonly #indexLock = new PostgresIndexLock({ pool: () => this.#pool, warn: (text) => this.logger.warn(text) });
  #schemaTurn: Promise<void> = Promise.resolve();
  #schema = "public";
  #insightRole: string | null = null;
  #arrays: Awaited<ReturnType<typeof PostgresReach.of>>["arrays"] = {};
  #searchIndex!: SearchIndex;
  #unwatch: (() => void) | null = null;

  override async onInit() {
    this.#pool = await this.#openPool();
    const { schema, pooled, arrays } = await this.#address.reach(async () => await PostgresReach.of(this.#pool));
    this.#arrays = arrays;
    this.#schema = schema ?? this.#schema;
    if (pooled) await this.#reopenPooled();
    this.#client = new PostgresAkanClient({ pool: this.#pool }, this.#plans);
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
    this.#unwatch = DatabaseAway.watch(this.#pool);
  }

  get #address() {
    const setting = ["POSTGRES_URL", "POSTGRES_URI"].find((name) => process.env[name] !== undefined);
    return new DatabaseAddress(setting ?? "database.postgres.url", this.config.url ?? "");
  }

  async #reopenPooled() {
    const { url = "" } = this.config;
    const prepares = PostgresUrl.namesPrepare(url);
    await this.#pool.end();
    this.#pool = await this.#openPool({ pooled: true, ...(prepares ? {} : { prepare: false }) });
    this.logger.info(
      `Postgres is reached through a pooler${prepares ? "" : "; statements are sent unprepared (`prepare=true` in the URL prepares them, for a pooler that keeps track of them)"}`,
    );
  }

  async #openPool({ pooled = false, ...session }: { pooled?: boolean; prepare?: false } = {}) {
    const { default: postgres } = await import("postgres");
    const { url, host, port, database, user: username, password } = this.config;
    const open = (options: object): Sql => {
      const { types, ...client } = this.#clientOptions();
      const told = Object.keys(this.#arrays).length ? { fetch_types: false } : {};
      const all = { ...client, types: { ...types, ...this.#arrays }, ...told, ...session, ...options };
      return url
        ? this.#address.read(() => postgres(url, all))
        : postgres({ host, port, database, username, password, ...all });
    };
    return new PostgresPool({
      size: Number(open(PostgresUrl.poolSizeOf(url ?? "")).options.max),
      open: (options) => open({ ...options, max: 1 }),
      hangTimeoutMs: this.config.hangTimeoutMs,
      pooled,
      poolerTimeoutMs: this.config.poolerTimeoutMs,
      onTrouble: (text) => {
        //? Security: until the first connection stands, the host this names may be a piece of the password.
        if (this.#client || !this.#address.mayBeCut) this.logger.warn(text);
      },
      onClose: () => this.#steadyCounts.forget(),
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
    this.#unwatch?.();
    await this.#searchIndex?.close();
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
    if (TransactionScope.live(this.#transaction)) return await OutlivingWork.whole(fn);
    const context: TransactionContext = { afterCommit: [] };
    const result = await PostgresTransaction.run(this.#pool, context, async (session) => {
      const client = new PostgresAkanClient({ session, transaction: context }, this.#plans);
      const work = async () => await OutlivingWork.whole(fn);
      return await this.#transaction.run(Object.assign(context, { client }), work);
    });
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
    TransactionScope.queue(active.root ?? active, fn, options);
  }

  transactionKey(): object | undefined {
    const context = TransactionScope.live(this.#transaction);
    return context?.root ?? context;
  }

  holdWrite(write: () => Promise<void>): () => Promise<void> {
    const context = TransactionScope.live(this.#transaction);
    if (!context) return write;
    context.held ??= this.#heldWrites(context);
    const { held } = context;
    held.add(write);
    return async () => await held.send();
  }

  #heldWrites(context: TransactionContext & { client: PostgresAkanClient }) {
    const link = { ...(context.client.link as PostgresSessionLink), isAhead: true };
    const ahead: typeof context = Object.assign(Object.create(context), {
      client: new PostgresAkanClient(link, this.#plans),
      root: context,
    });
    return new HeldWrites(async (write) => await this.#transaction.run(ahead, write));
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

  schemaName() {
    return this.#schema;
  }

  async hasTable(table: string) {
    const row = await this.getConnection()
      .prepare(`SELECT to_regclass($1) IS NOT NULL AS "exists"`)
      .get<{ exists: boolean }>(quoteIdent(table));
    return !!row?.exists;
  }

  async indexesBuilt(table: string) {
    try {
      await this.#statistics.indexesBuilt(table);
    } catch (error) {
      this.#warnUncounted(table, error);
    }
  }

  async rowsWritten(written: ReadonlyMap<string, number>) {
    try {
      const tables = await BulkWrites.tablesOf(this, written);
      for (const table of tables) await this.#statistics.count(table);
      if (this.#searchIndex.holds(tables))
        await this.#statistics.patiently("search_doc", async () => await this.#searchIndex.analyze());
    } catch (error) {
      this.#warnUncounted([...written.keys()].join(", "), error);
    }
  }

  #warnUncounted(table: string, error: unknown) {
    this.logger.warn(
      `Statistics of ${table} were not set up, so a page of it may be sorted instead of read from its index: ${error instanceof Error ? error.message : error}`,
    );
  }

  async hasValidIndex(name: string) {
    const row = await this.getConnection()
      .prepare(`SELECT indisvalid AS "valid" FROM pg_index WHERE indexrelid = to_regclass($1)`)
      .get<{ valid: boolean }>(quoteIdent(name));
    return !!row?.valid;
  }

  async indexDefinitions(table: string, indexes: Omit<CreateIndexProps, "name">[]) {
    try {
      const rows = await this.#onEmptyCopy(quoteIdent(table), async (client, probe) => {
        for (const [idx, index] of indexes.entries())
          await client.execute(this.dialect.createIndex({ ...index, name: `${probe}_${idx}`, table: probe }));
        const { sql, params } = this.dialect.indexesOf(probe);
        return await client.prepare(sql).all<{ name: string; definition: string }>(...params);
      });
      const definitions = new Map(rows.map(({ name, definition }) => [name, definition]));
      return indexes.map((_, idx) => definitions.get(`${PostgresDatabase.#probe}_${idx}`));
    } catch (error) {
      this.logger.warn(
        `Could not compare the indexes on ${table} with its declared ones, so none of them is taken for a declared index: ${error instanceof Error ? error.message : String(error)}`,
      );
      return indexes.map(() => undefined);
    }
  }

  // Two `CONCURRENTLY` on one table wait for each other until Postgres ends one, so a table has one lock. A server of
  // 4.0.0 locks the index it builds and no other: the locks of all of them keep it apart as well.
  static #indexLocks(names: string[], table?: string) {
    const locks = [...new Set(names)].sort().map((name) => `akan:index:${name}`);
    return table ? [`akan:indexes:${table}`, ...locks] : locks;
  }

  //? Postgres prints a trigger in its own words, so two are the same only as it prints them both.
  async holdsTriggers(table: string, triggers: [name: string, sql: string][]) {
    const printedOn = async (client: AkanSqlClient, on: string) => {
      const rows = await client
        .prepare(
          `SELECT tgname AS "name", pg_get_triggerdef(oid) AS "definition" FROM pg_trigger WHERE tgrelid = to_regclass(?) AND tgname = ANY(?::text[])`,
        )
        .all<{ name: string; definition: string }>(
          on,
          triggers.map(([name]) => name),
        );
      return new Map(rows.map(({ name, definition }) => [name, definition.replace(/ ON .+? FOR EACH ROW/, "")]));
    };
    const held = await printedOn(this.getConnection(), table);
    if (held.size !== triggers.length) return false;
    try {
      const wanted = await this.#onEmptyCopy(table, async (client, probe) => {
        for (const [, sql] of triggers) await client.execute(sql.replace(` ON ${table} `, ` ON ${quoteIdent(probe)} `));
        return [...(await printedOn(client, quoteIdent(probe)))];
      });
      return wanted.length === triggers.length && wanted.every(([name, definition]) => held.get(name) === definition);
    } catch (error) {
      this.logger.warn(
        `Could not compare the search triggers of ${table} with the ones this release makes, so they are replaced: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  // Under a savepoint: a failed statement would abort the schema transaction.
  async #onEmptyCopy<Row>(table: string, run: (client: AkanSqlClient, probe: string) => Promise<Row[]>) {
    const probe = PostgresDatabase.#probe;
    return await this.transaction(async () => {
      const { session, transaction } = this.getConnection().link as PostgresSessionLink;
      await transaction.held?.send();
      const probed = async (savepoint: TransactionSql) =>
        await PostgresTransaction.whileOpen(transaction, async () => {
          const client = new PostgresAkanClient({ session: savepoint, transaction });
          await client.execute(`CREATE TEMP TABLE ${quoteIdent(probe)} (LIKE ${table})`);
          const rows = await run(client, probe);
          await client.execute(`DROP TABLE ${quoteIdent(probe)}`);
          return rows;
        });
      return (await session.savepoint(probed)) as Row[];
    });
  }

  // `CREATE INDEX` blocks writes; `CONCURRENTLY` cannot run in a transaction, and a failed build leaves an invalid
  // index `IF NOT EXISTS` keeps. Session locks replace the schema lock, which would stall other schemas.
  async buildIndexConcurrently({ name, next, create, replace, table, declared = [], record }: ConcurrentIndexBuild) {
    const build = async (send: PostgresSend) => {
      const valid = async (index: string) =>
        (
          await send(`SELECT indisvalid AS "valid" FROM pg_index WHERE indexrelid = to_regclass($1)`, [
            quoteIdent(index),
          ])
        ).at(0)?.valid as boolean | undefined;
      const recorded = async () => {
        if (record) await send(this.#meta.writing, [record.key, record.hash, String(Date.now())]);
      };
      const state = await valid(name);
      if (!replace) {
        if (state) return;
        if (state === false) await send(`DROP INDEX CONCURRENTLY IF EXISTS ${quoteIdent(name)}`);
        await send(create(name));
        await recorded();
        return;
      }
      if (state && record && (await send(this.#meta.reading, [record.key])).at(0)?.value === record.hash) return;
      // Built beside the old one and swapped in, so the rows refusing the new definition leaves the old in place.
      await send(`DROP INDEX CONCURRENTLY IF EXISTS ${quoteIdent(next)}`);
      try {
        await send(create(next));
      } catch (error) {
        await send(`DROP INDEX CONCURRENTLY IF EXISTS ${quoteIdent(next)}`);
        throw error;
      }
      //? A plain DROP INDEX locks the whole table: behind one report that reads it, every read and write would wait.
      const [now, was, built] = [name, this.dialect.indexName(`${next}_was`), next].map(quoteIdent);
      await send(
        `ALTER INDEX IF EXISTS ${now} RENAME TO ${was}; ALTER INDEX ${built} RENAME TO ${now}; ALTER INDEX IF EXISTS ${was} RENAME TO ${built}`,
      );
      await send(`DROP INDEX CONCURRENTLY IF EXISTS ${built}`);
      await recorded();
    };
    //? A server of 4.0.0 may leave the lock behind with the index built.
    const isNeedless = async () =>
      (!replace || (!!record && (await this.#meta.get(record.key)) === record.hash)) &&
      (await this.hasValidIndex(name));
    await this.#indexLock.hold(name, PostgresDatabase.#indexLocks([name, ...declared], table), build, isNeedless);
    StatementProbe.schemaChanged();
  }

  async dropIndexLeftAside(name: string, table: string, declared: string[]) {
    const drop = async (send: PostgresSend) => {
      await send(`DROP INDEX CONCURRENTLY IF EXISTS ${quoteIdent(name)}`);
      this.logger.info(`Dropped index ${name} on ${table}, which a start that ended early left there`);
    };
    //? Whoever has the locks may be building this very one. A start does not wait for that; the next one looks again.
    await this.#indexLock.hold(name, PostgresDatabase.#indexLocks([name, ...declared], table), drop, async () => true);
    StatementProbe.schemaChanged();
  }

  async dropIndexConcurrently(name: string, table?: string, declared: string[] = []) {
    await this.#indexLock.hold(name, PostgresDatabase.#indexLocks([name, ...declared], table), async (send) => {
      await send(`DROP INDEX CONCURRENTLY IF EXISTS ${quoteIdent(name)}`);
    });
    StatementProbe.schemaChanged();
  }
}
