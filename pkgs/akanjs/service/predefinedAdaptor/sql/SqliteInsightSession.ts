import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { InsightQueryError } from "../../insightQueryError";
import { MEMBER_TABLE_PREFIX } from "./members/types";
import { MigrationTables } from "./MigrationTables";
import type { SqliteInsightProcesses } from "./SqliteInsightProcesses";
import type { InsightSession } from "./types";

/**
 * Attached to a fresh in-memory connection under a random schema, every `_doc` table shadowed by a TEMP view omitting
 * it, and a table of a list field's elements by one that shows none: bun:sqlite has no authorizer, and no text check
 * can hold since SQLite reads `'admin'.'_doc'` as the column. `query_only` refuses every write, whatever the text. The
 * connection is in a process of its own, made for each read.
 */
export class SqliteInsightSession implements InsightSession {
  // Refused by name, as a schema argument can be computed: raw pages and ANALYZE's STAT4 index samples.
  static readonly #unnameable = ["sqlite_dbpage", "sqlite_stat3", "sqlite_stat4"];
  // The migration ledger keeps every document a run rewrote as it was and became, and the params it was run with.
  static readonly #ledger = [MigrationTables.run, MigrationTables.change];
  static readonly #documentColumn = "_doc";

  readonly #file: string;
  readonly #processes: SqliteInsightProcesses;
  readonly #cleanup: () => Promise<void>;
  readonly #source = `akan_insight_${randomBytes(8).toString("hex")}`;
  readonly #hidden = [this.#source, ...SqliteInsightSession.#unnameable, ...SqliteInsightSession.#ledger];
  readonly #closed = new AbortController();
  readonly #reads = new Set<Promise<unknown>>();

  private constructor(file: string, processes: SqliteInsightProcesses, cleanup: () => Promise<void>) {
    this.#file = file;
    this.#processes = processes;
    this.#cleanup = cleanup;
  }

  static open(file: string, processes: SqliteInsightProcesses) {
    return new SqliteInsightSession(file, processes, async () => undefined);
  }

  /** No second connection can open an in-memory database, so it is read from a copy that lives for one session. */
  static async openSnapshot(bytes: Uint8Array, processes: SqliteInsightProcesses) {
    const dir = await mkdtemp(path.join(tmpdir(), "akan-insight-"));
    const remove = async () => await rm(dir, { recursive: true, force: true });
    try {
      const file = path.join(dir, "snapshot.db");
      await writeFile(file, bytes);
      return new SqliteInsightSession(file, processes, remove);
    } catch (error) {
      await remove();
      throw error;
    }
  }

  async read(statement: string, timeoutMs: number) {
    const lowered = statement.toLowerCase();
    const named = this.#hidden.find((name) => lowered.includes(name));
    if (named) throw new InsightQueryError("invalidInsightQuery", `An insight query cannot name \`${named}\`.`);
    const rows = this.#processes.ask(
      {
        file: this.#file,
        source: this.#source,
        hiddenColumn: SqliteInsightSession.#documentColumn,
        hiddenTables: MEMBER_TABLE_PREFIX,
        statement,
      },
      timeoutMs,
      this.#closed.signal,
    );
    const settled = rows.catch(() => undefined);
    this.#reads.add(settled);
    void settled.then(() => this.#reads.delete(settled));
    return await rows;
  }

  async close() {
    this.#closed.abort(new InsightQueryError("insightUnavailable", "The insight session is closed."));
    await Promise.all(this.#reads);
    await this.#cleanup();
  }
}
