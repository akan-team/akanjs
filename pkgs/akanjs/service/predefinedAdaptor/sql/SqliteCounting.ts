import { type Database, SQLiteError } from "bun:sqlite";
import type { Logger } from "akanjs/common";
import { BulkWrites } from "./BulkWrites";
import type { SqliteWait } from "./driver/sqliteWriteLine";
import { type ReadInTurn, type SqliteIndex, SqliteSampler } from "./SqliteSampler";
import { type FullIndex, SqliteStatistics, type ToldIndex } from "./SqliteStatistics";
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
  readonly #recounted = new Set<string>();

  constructor(options: SqliteCountingOptions) {
    this.#options = options;
  }

  liveShareOf(table: string) {
    return this.#statistics.liveShareOf(table);
  }

  toldOf(table: string): ReadonlyMap<string, ToldIndex> | undefined {
    return this.#statistics.toldOf(table);
  }

  crowdedOf(table: string): ReadonlySet<string> | undefined {
    return this.#statistics.crowdedOf(table);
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

  /**
   * Takes what another process counted, counts the tables that are of another size by now or of other rows, and tells of
   * the indexes with a condition that were emptied or filled again since.
   */
  async keepUp() {
    const { read, reload } = this.#options;
    if (await read((db) => this.#statistics.isBehind(db))) {
      await read((db) => this.#statistics.recall(db));
      await reload();
    }
    const grown = await read((db) => [...this.#statistics.filledOf(db), ...this.#statistics.grownOf(db)]);
    await this.#warning(async () => void grown.push(...(await this.#crowdedSince(new Set(grown)))));
    if (!grown.length) grown.push(...(await this.#unrecorded()));
    if (grown.length) await this.rowsWritten(new Map(grown.map((table) => [table, Number.POSITIVE_INFINITY])));
    await this.#warning(async () => {
      const turned: FullIndex[] = [];
      for (const index of await read((db) => this.#statistics.fullOf(db)))
        if (await this.#hasTurned(index)) turned.push(index);
      if (turned.length) await this.#tell((db) => this.#statistics.retell(db, turned));
    });
  }

  /** The tables most of whose rows meet the condition of an index by now that few met when they were counted. */
  async #crowdedSince(known: ReadonlySet<string>) {
    const { read } = this.#options;
    const sampler = new SqliteSampler(read);
    const crowded: string[] = [];
    for (const [table, wheres] of await read((db) => this.#statistics.scarceOf(db))) {
      if (known.has(table)) continue;
      const shares = await sampler.sharesOf(table, wheres);
      if (shares.some(SqliteStatistics.isCrowdedAtAGlance)) crowded.push(table);
    }
    return crowded;
  }

  //? One a minute, and each once: a server of an earlier release may count it again and leave the record out.
  async #unrecorded() {
    const unrecorded = await this.#options.read((db) => this.#statistics.unrecordedOf(db));
    const next = unrecorded.filter((table) => !this.#recounted.has(table)).slice(0, 1);
    for (const table of next) this.#recounted.add(table);
    return next;
  }

  async #hasTurned(index: FullIndex) {
    try {
      return await this.#options.read((db) => this.#statistics.hasTurned(db, index));
    } catch (error) {
      //? Another server dropped the index since, or its condition always holds: SQLite then refuses it by its name.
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
    if (!tables.length) return;
    const gathered = await this.#statistics.gather(tables, this.#options.read);
    await this.#tell((db) => this.#statistics.write(db, gathered));
  }

  async #tell(tell: (db: Database) => void) {
    const { owner, write, reload } = this.#options;
    await owner.transaction(async () => await write(tell));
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
