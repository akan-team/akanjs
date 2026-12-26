import type { Database } from "bun:sqlite";
import type { SqliteWriteLine } from "./driver/sqliteWriteLine";
import { SearchLayouts } from "./search/searchLayouts";
import type { SearchIndexFile } from "./search/types";
import { SqliteDisk } from "./SqliteDisk";
import { renameTable } from "./sqliteMain";

interface SqliteSearchHost {
  db: Database;
  line: SqliteWriteLine;
  wait: Parameters<SqliteWriteLine["outwait"]>[1];
}

/** What the search index asks of a SQLite file and of no other database. */
export class SqliteSearchFile implements SearchIndexFile {
  readonly layouts = new SearchLayouts();
  readonly #host: () => SqliteSearchHost;

  constructor(host: () => SqliteSearchHost) {
    this.#host = host;
  }

  async patiently<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
    return await this.#host().line.patiently(signal, run);
  }

  disk() {
    return SqliteDisk.of(this.#host().db);
  }

  async renameTable(from: string, to: string) {
    const { db, line, wait } = this.#host();
    await line.outwait(() => renameTable(db, from, to), wait);
  }
}
