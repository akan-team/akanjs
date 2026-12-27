import { type Database, SQLiteError } from "bun:sqlite";
import type { Logger } from "akanjs/common";
import { BulkWrites } from "./BulkWrites";
import type { SqliteWait } from "./driver/sqliteWriteLine";
import type { ReadInTurn, SqliteIndex } from "./SqliteSampler";
import { type CountedIndex, SqliteStatistics } from "./SqliteStatistics";
import type { DocumentDatabaseOwner } from "./types";

export interface SqliteCountingOptions {
  owner: DocumentDatabaseOwner & Required<Pick<DocumentDatabaseOwner, "transaction">>;
  read: ReadInTurn;
  /** Runs `write` once no other process's lock is in the way. */
  write: (write: (db: Database) => void, wait?: SqliteWait) => Promise<void>;
  /** Has the connections that only read take what was counted. */
  reload: () => Promise<void>;
  onAssumed: () => void;
  logger: () => Logger;
}

/** Decides when the tables of one database are counted. */
export class SqliteCounting {
  readonly #options: SqliteCountingOptions;
  readonly #statistics = new SqliteStatistics();

  constructor(options: SqliteCountingOptions) {
    this.#options = options;
  }

  liveShareOf(table: string) {
    return this.#statistics.liveShareOf(table);
  }

  indexesOf(table: string) {
    return this.#statistics.indexesOf(table);
  }

  async analyze() {
    const { read } = this.#options;
    await this.#gather(await read((db) => this.#statistics.dueOf(db)));
    await this.#assume(await read((db) => this.#statistics.untoldOf(db)));
  }

  async analyzeAtBoot(patienceMs: number) {
    const { read, write } = this.#options;
    const wait = { askedAt: performance.now(), patienceMs };
    await this.#warning(async () => {
      const due = await read((db) => this.#statistics.dueOf(db));
      const gathered = await this.#statistics.gather(due, read);
      await write((db) => {
        if (due.length) this.#statistics.write(db, gathered);
        else this.#statistics.recall(db);
        this.#statistics.assume(db, this.#statistics.untoldOf(db));
      }, wait);
    });
  }

  async indexesBuilt(table: string) {
    const { read } = this.#options;
    await this.#warning(async () => {
      await this.#assume(await read((db) => this.#statistics.untoldOf(db, table)));
      if (await read((db) => this.#statistics.isMissing(db, table))) await this.#gather([table]);
    });
  }

  async rowsWritten(written: ReadonlyMap<string, number>) {
    const { owner } = this.#options;
    await this.#warning(async () => {
      const tables = await BulkWrites.tablesOf(owner, written);
      if (owner.getSearchIndex()?.holds(tables)) tables.push("search_doc");
      await owner.afterCommit(async () => await this.#gather(tables));
    });
  }

  /** Takes what another process counted. */
  async catchUp() {
    const { read, reload } = this.#options;
    await this.#warning(async () => {
      if (!(await read((db) => this.#statistics.isBehind(db)))) return;
      await read((db) => this.#statistics.recall(db));
      await reload();
    });
  }

  /** Counts the tables whose size or empty fields are others by now than were counted, and those that lack a figure. */
  async keepUp() {
    const { read } = this.#options;
    await this.catchUp();
    const due = await read((db) => [
      ...this.#statistics.filledOf(db),
      ...this.#statistics.grownOf(db),
      ...this.#statistics.halfCountedOf(db),
    ]);
    for (const [table, index] of this.#statistics.counted) if (await this.#hasMoved(table, index)) due.push(table);
    if (due.length) await this.rowsWritten(new Map(due.map((table) => [table, Number.POSITIVE_INFINITY])));
  }

  async #hasMoved(table: string, index: CountedIndex) {
    try {
      return await this.#options.read((db) => this.#statistics.hasMoved(db, table, index));
    } catch (error) {
      //? Another server dropped the index since its figures were taken over, and the tables that are due still count.
      if (error instanceof SQLiteError) return false;
      throw error;
    }
  }

  async #assume(untold: SqliteIndex[]) {
    const { owner, write, onAssumed } = this.#options;
    if (!untold.length) return;
    await write((db) => this.#statistics.assume(db, untold));
    await owner.afterCommit(onAssumed);
  }

  async #gather(tables: string[]) {
    const { owner, read, write, reload } = this.#options;
    if (!tables.length) return;
    const gathered = await this.#statistics.gather(tables, read);
    await owner.transaction(async () => {
      await write((db) => {
        this.#statistics.write(db, gathered);
      });
    });
    await owner.afterCommit(reload);
  }

  // Statistics only steer the planner: a write lock another process holds past `busyTimeoutMs` must not stop a boot.
  async #warning(run: () => Promise<void>) {
    try {
      await run();
    } catch (error) {
      this.#options
        .logger()
        .warn(`SQLite statistics were not refreshed: ${error instanceof Error ? error.message : error}`);
    }
  }
}
