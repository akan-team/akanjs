import { spyOn } from "bun:test";
import { ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, type DocumentSchema, from, into } from "akanjs/document";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { ListWays } from "./ListWays";
import type { SentQuery } from "./sentStatements.fixture";
import { SqlDocumentStore } from "./SqlDocumentStore";
import type { SqliteDatabase } from "./SqliteDatabase";
import { SqliteSteps } from "./sqliteSteps.fixture";
import type { AkanSqlClient, AkanSqlStatement } from "./types";

class LookInput extends via((f) => ({
  room: f(ID),
  phase: f(String),
  score: f(Int),
  parent: f(ID).optional(),
  gone: f(String).optional(),
  tags: f([String]),
  note: f(String).optional(),
})) {}
class LookObject extends via(LookInput, () => ({})) {}
class LightLook extends via(LookObject, ["room"] as const, () => ({})) {}
class Look extends via(LookObject, LightLook, () => ({})) {}
class LookInsight extends via(Look, (f) => ({
  count: f(Int, { default: 0, accumulate: {} }),
  done: f(Int, { default: 0, accumulate: { phase: "done" } }),
})) {}
const constant = ConstantRegistry.buildModel("lookRow", LookInput, LookObject, Look, LightLook, LookInsight, {
  LookInput,
  LookObject,
  Look,
  LightLook,
  LookInsight,
});
class LookFilter extends from(Look, () => ({ query: {}, sort: {} })) {}
class LookDoc extends by(Look) {}
class LookModel extends into(LookDoc, LookFilter, constant, () => ({})) {}
const database = DatabaseRegistry.buildModel(
  "lookRow",
  LookInput as unknown as DatabaseCls<InstanceType<typeof LookInput>>,
  LookDoc,
  LookModel,
  LookObject,
  LookInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  LookFilter,
);

export interface StoredLook {
  id: string;
  createdAt: number;
  removedAt?: number | null;
  doc: Record<string, unknown>;
}

const clientOf = (client: AkanSqlClient, around: (sent: SentQuery, send: () => Promise<unknown>) => unknown) => ({
  execute: (sql: string, params?: unknown[]) => client.execute(sql, params),
  close: () => client.close(),
  prepare: (sql: string) => {
    const statement = client.prepare(sql);
    const sent = (way: "run" | "get" | "all") =>
      (async (...params: unknown[]) =>
        await around({ sql, params }, async () => await statement[way](...params))) as never;
    return { heldMs: 0, run: sent("run"), get: sent("get"), all: sent("all") } as AkanSqlStatement;
  },
});

/** One SQLite file with one model, whose reads can be watched, or be sent as if nothing were looked up before. */
export class LookedStore {
  readonly driver: SqlDriver;
  readonly store: SqlDocumentStore;
  #copies = 0;

  private constructor(driver: SqlDriver, store: SqlDocumentStore) {
    this.driver = driver;
    this.store = store;
  }

  static async open(schema: DocumentSchema, rows: StoredLook[], options: { memory?: boolean } = {}) {
    const looked = await LookedStore.start(schema, options);
    await looked.insert(rows);
    await looked.sqlite.analyze();
    return looked;
  }

  /** As a server does that finds the rows of an earlier one, or of others beside it, in `file`. */
  static async start(
    schema: DocumentSchema,
    { file, memory, journalMode }: { file?: string; memory?: boolean; journalMode?: "WAL" | "DELETE" } = {},
  ) {
    const driver = await ConformanceEnv.openSqlDriver("sqlite", {
      memory,
      sqlite: { ...(file && { filePath: file }), ...(journalMode && { journalMode }) },
    });
    const looked = new LookedStore(
      driver,
      new SqlDocumentStore(driver.database, constant, database, schema, driver.dialect),
    );
    await looked.store.ensure();
    return looked;
  }

  static insertOf(rows: StoredLook[]): SentQuery {
    return {
      sql: `INSERT INTO "lookRow" ("id", "createdAt", "updatedAt", "removedAt", "_doc")
        SELECT "value"->>'id', "value"->>'createdAt', "value"->>'createdAt', "value"->>'removedAt', "value"->'doc'
        FROM json_each(?)`,
      params: [JSON.stringify(rows)],
    };
  }

  static isLook({ sql }: SentQuery) {
    return sql.startsWith("SELECT (SELECT ");
  }

  /** Whether it reads by an index named to SQLite, a look aside. */
  static isHeld(sent: SentQuery) {
    return sent.sql.includes(" INDEXED BY ") && !LookedStore.isLook(sent);
  }

  get sqlite() {
    return this.driver.database as SqliteDatabase;
  }

  get file() {
    return this.sqlite.config.filePath;
  }

  async insert(rows: StoredLook[]) {
    const { sql, params } = LookedStore.insertOf(rows);
    await this.driver.database
      .getConnection()
      .prepare(sql)
      .run(...params);
  }

  /** What `run` gives and the statements it sends, `after` each of which another may do its work. */
  async watch<T>(run: () => Promise<T>, after?: (sent: SentQuery) => Promise<unknown>) {
    const sent: SentQuery[] = [];
    const connected = this.sqlite as { getConnection: () => AkanSqlClient };
    const connect = connected.getConnection.bind(this.sqlite);
    const clients = new WeakMap<AkanSqlClient, AkanSqlClient>();
    const spies = [
      spyOn(connected, "getConnection").mockImplementation(() => {
        const client = connect();
        const watched =
          clients.get(client) ??
          (clientOf(client, async (query, send) => {
            sent.push(query);
            const result = await send();
            await after?.(query);
            return result;
          }) as AkanSqlClient);
        clients.set(client, watched);
        return watched;
      }),
      spyOn(ListWays.prototype, "of").mockReturnValue(null),
      spyOn(this.sqlite, "readSteady").mockImplementation(async (_sql, _params, read) => await read()),
    ];
    try {
      return { answer: await run(), sent };
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  }

  /** The same of a store that never looks. */
  async plainly<T>(run: () => Promise<T>) {
    const spy = spyOn(this.sqlite, "readPlans").mockReturnValue(null);
    return await this.watch(run).finally(() => spy.mockRestore());
  }

  //? Of a copy: on Linux it is another SQLite than the server's, and its close would delete the log the server writes to.
  async steps() {
    const copy = `${this.file}.${this.#copies++}`;
    await this.driver.database.getConnection().execute(`VACUUM INTO '${copy}'`);
    return new SqliteSteps(copy);
  }

  async close() {
    await this.driver.close();
  }
}
