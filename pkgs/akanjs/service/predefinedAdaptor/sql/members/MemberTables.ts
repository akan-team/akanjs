import { AsyncLocalStorage } from "node:async_hooks";
import type { Logger } from "akanjs/common";
import { StatementProbe } from "../statementProbe";
import type { DocumentDatabaseOwner, PrunedIndex, SqlDialect, UndeclaredIndex } from "../types";
import { quoteIdent } from "../values";
import { DeclaredMembers } from "./DeclaredMembers";
import type { MemberEngine, MemberIndex } from "./types";

export interface MemberTablesOptions {
  owner: DocumentDatabaseOwner;
  table: string;
  dialect: SqlDialect;
  engine: MemberEngine;
  declared: DeclaredMembers;
  logger: Logger;
}

/**
 * The side tables of one model: made with their triggers in the schema step, and filled with the rows already there a
 * few at a time. How far that got is stored with every step, so a restart goes on from there and processes share it.
 */
export class MemberTables {
  static readonly #done = "done";
  static readonly #from = "after:";
  /** What the tables of one database may take of its start together. */
  static readonly #atStartMs = 1000;
  static readonly #spentAtStart = new WeakMap<DocumentDatabaseOwner, number>();
  //? A step on SQLite holds the thread that answers every request, one on Postgres only the rows it copies.
  static readonly #stepMs = { sqlite: 10, postgres: 50 };
  static readonly #firstStepRows = 200;
  static readonly #stepRows = { least: 20, most: 5000 };
  static readonly #retryMs = 5000;
  static readonly #lockWaitMs = 500;
  //? A model first used inside a transaction would fill its table in that one, and lose the rows with its rollback.
  static readonly #outside = AsyncLocalStorage.snapshot();
  readonly #options: MemberTablesOptions;
  readonly #ready = new Set<string>();
  #indexes: MemberIndex[] = [];
  /** Tables in use with the rows an earlier release took other elements from, each with the key of that filling. */
  #renewed: MemberIndex[] = [];
  #filling: Promise<void> | null = null;
  #isClosed = false;
  readonly #closed = Promise.withResolvers<void>();

  constructor(options: MemberTablesOptions) {
    this.#options = options;
  }

  /** The indexes that hold every row they should, so that a read may rest on them. */
  ready(): MemberIndex[] {
    return this.#ready.size ? this.#indexes.filter(({ name }) => this.#ready.has(name)) : [];
  }

  async read() {
    this.#indexes = await this.#options.declared.read();
  }

  /** Runs in the schema step, where no other process makes the same tables. */
  async make() {
    const { owner, engine, table } = this.#options;
    const client = owner.getConnection();
    this.#renewed = [];
    for (const { name, metaKey, ...spec } of this.#indexes) {
      const reached = (await engine.isWhole(client, name, table)) ? await owner.getMeta(metaKey) : undefined;
      if (reached === MemberTables.#done) this.#ready.add(name);
      if (reached === undefined) {
        for (const statement of [...engine.drop(name, table), ...engine.definition(name, spec)])
          await client.execute(statement);
        await owner.setMeta(metaKey, MemberTables.#from);
      }
      const renewedKey = DeclaredMembers.renewedKey(table, name);
      if (await engine.renew?.(client, name, spec)) await owner.setMeta(renewedKey, MemberTables.#from);
      if (engine.leftOut && (await owner.getMeta(renewedKey))?.startsWith(MemberTables.#from))
        this.#renewed.push({ ...engine.leftOut(spec), name, metaKey: renewedKey, isRefilled: true });
    }
  }

  /** Fills what a start has time for, and leaves the rest to the background. */
  async fill() {
    const { owner } = this.#options;
    const startedAt = performance.now() - (MemberTables.#spentAtStart.get(owner) ?? 0);
    const left = () => !this.#isClosed && performance.now() - startedAt < MemberTables.#atStartMs;
    const unfilled: MemberIndex[] = [];
    for (const index of this.#indexes)
      if (!this.#ready.has(index.name) && !(await this.#fillWhile(index, left))) unfilled.push(index);
    MemberTables.#spentAtStart.set(owner, performance.now() - startedAt);
    const later = [...unfilled, ...this.#renewed];
    if (!later.length || this.#isClosed) return;
    if (unfilled.length)
      this.#options.logger.info(
        `The rows of ${this.#options.table} are being indexed by ${unfilled.map(({ list }) => list).join(", ")} in the background; until that is done a filter on an element reads them all`,
      );
    this.#filling = MemberTables.#outside(async () => await this.#fillLater(later));
  }

  async close() {
    this.#isClosed = true;
    this.#closed.resolve();
    await this.#filling;
  }

  async undeclared(): Promise<(UndeclaredIndex & { metaKey: string })[]> {
    const { owner, table } = this.#options;
    const prefix = DeclaredMembers.metaPrefix(table);
    const names = new Set(this.#indexes.map(({ name }) => name));
    return (await owner.listMeta(prefix))
      .map(({ key }) => ({ table, name: key.slice(prefix.length), unique: false, metaKey: key }))
      .filter(({ name }) => !names.has(name));
  }

  async prune(): Promise<PrunedIndex[]> {
    const { owner, engine, table, logger } = this.#options;
    const pruned: PrunedIndex[] = [];
    for (const { metaKey, ...index } of await this.undeclared()) {
      const drop = async () => {
        for (const statement of engine.drop(index.name, table)) await owner.getConnection().execute(statement);
        await owner.deleteMeta(metaKey);
        await owner.deleteMeta(DeclaredMembers.renewedKey(table, index.name));
      };
      try {
        await (owner.lockSchema ? owner.lockSchema(drop) : drop());
        logger.info(`Dropped index ${index.name} on ${table}, which no declaration builds any more`);
        pruned.push(index);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.warn(
          `Index ${index.name} on ${table} is no longer built by a declaration, and dropping it failed: ${message}`,
        );
        pruned.push({ ...index, error: message });
      }
    }
    return pruned;
  }

  async #fillLater(indexes: MemberIndex[]) {
    const startedAt = performance.now();
    for (const index of indexes)
      while (!this.#isClosed) {
        try {
          if (await this.#fillWhile(index, () => !this.#isClosed, true)) break;
        } catch (error) {
          if (this.#isClosed) return;
          this.#options.logger.warn(
            `Indexing ${index.table} by ${index.list} stopped and is tried again: ${error instanceof Error ? error.message : error}`,
          );
          await Promise.race([this.#closed.promise, Bun.sleep(MemberTables.#retryMs)]);
        }
      }
    if (this.#isClosed) return;
    const seconds = Math.round((performance.now() - startedAt) / 1000);
    this.#options.logger.info(`The rows of ${this.#options.table} are indexed by element after ${seconds} s`);
  }

  /** False when it was stopped before every row was in. */
  async #fillWhile(index: MemberIndex, goesOn: () => boolean, rests = false) {
    const stepMs = MemberTables.#stepMs[this.#options.dialect.name];
    let rows = MemberTables.#firstStepRows;
    while (goesOn()) {
      const from = performance.now();
      const isDone = await StatementProbe.unplanned(async () => await this.#step(index, rows));
      if (isDone) {
        this.#ready.add(index.name);
        return true;
      }
      const took = performance.now() - from;
      const { least, most } = MemberTables.#stepRows;
      rows = Math.min(most, Math.max(least, Math.round((rows * stepMs) / Math.max(1, took))));
      await Bun.sleep(rests ? Math.max(1, took) : 0);
    }
    return false;
  }

  /** One step and the place it reached, in one transaction: of two processes the second goes on where the first ended. */
  async #step({ name, metaKey, isRefilled, ...spec }: MemberIndex, rows: number): Promise<boolean> {
    const { owner, engine, dialect } = this.#options;
    const isPostgres = dialect.name === "postgres";
    const step = async () => {
      const client = owner.getConnection();
      //? Under Postgres's own second of patience with a deadlock, so that this step gives way and never a request.
      if (isPostgres) await client.execute(`SET LOCAL lock_timeout = ${MemberTables.#lockWaitMs}`);
      const at = await client
        .prepare(`SELECT "value" FROM "_akan_meta" WHERE "key" = ?${isPostgres ? " FOR UPDATE" : ""}`)
        .get<{ value: string }>(metaKey);
      if (at?.value === MemberTables.#done) return true;
      const after = at?.value.slice(MemberTables.#from.length) ?? "";
      const next = await client
        .prepare(
          `SELECT max("id") AS "last", count(*) AS "found" FROM (SELECT "id" FROM ${quoteIdent(spec.table)} WHERE "id" > ? ORDER BY "id" LIMIT ${rows}) AS "_next"`,
        )
        .get<{ last: string | null; found: number }>(after);
      if (next?.last)
        for (const statement of [isRefilled ? engine.takeOut?.(name, spec) : null, engine.fill(name, spec)])
          if (statement) await client.prepare(statement).run(after, next.last);
      const isDone = Number(next?.found ?? 0) < rows;
      await owner.setMeta(metaKey, isDone ? MemberTables.#done : `${MemberTables.#from}${next?.last}`);
      if (isDone && isPostgres) await client.execute(`ANALYZE ${quoteIdent(name)}`);
      return isDone;
    };
    const together = isPostgres ? owner.transaction?.bind(owner) : owner.lockSchema?.bind(owner);
    return await (together ? together(step) : step());
  }
}
