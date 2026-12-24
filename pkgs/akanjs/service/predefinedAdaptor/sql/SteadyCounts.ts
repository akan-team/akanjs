import type { Database, Statement } from "bun:sqlite";

/** Answers a costly count from the last one made, while nothing has been written to the database since. */
export class SteadyCounts {
  static readonly #limit = 256;
  readonly #version: Statement;
  readonly #costly = new Set<string>();
  readonly #kept = new Map<string, unknown>();
  #keptAt = "";

  constructor(
    db: Database,
    private readonly costlyMs = 0.2,
  ) {
    //? data_version moves on another connection's commit only, total_changes() on this one's rows, a DROP on neither.
    this.#version = db.query(
      `SELECT (SELECT "data_version" FROM pragma_data_version), total_changes(), (SELECT "schema_version" FROM pragma_schema_version)`,
    );
  }

  /**
   * `read` runs its statement before it first waits, so no write falls between the version and the count. One held up by
   * the event loop may be passed by a write, and what it counts is then kept under a version nobody asks for again.
   */
  async read<T>(sql: string, params: readonly unknown[], read: () => Promise<T>): Promise<T> {
    if (!this.#costly.has(sql)) return await this.#timed(sql, read);
    const key = SteadyCounts.keyOf(sql, params);
    if (key === null) return await read();
    const at = String(this.#version.values()[0]);
    if (at !== this.#keptAt) {
      this.#kept.clear();
      this.#keptAt = at;
    } else if (this.#kept.has(key)) return this.#kept.get(key) as T;
    const result = await read();
    if (at !== this.#keptAt) return result;
    if (this.#kept.size >= SteadyCounts.#limit) this.#kept.clear();
    this.#kept.set(key, result);
    return result;
  }

  async #timed<T>(sql: string, read: () => Promise<T>): Promise<T> {
    const startedAt = performance.now();
    const reading = read();
    const isCostly = performance.now() - startedAt >= this.costlyMs;
    if (isCostly && this.#costly.size >= SteadyCounts.#limit) this.#costly.clear();
    if (isCostly) this.#costly.add(sql);
    return await reading;
  }

  //? JSON writes NaN and Infinity as null, which would answer one bound with another's count.
  static keyOf(sql: string, params: readonly unknown[]): string | null {
    const isPlain = params.every(
      (param) =>
        param === null || typeof param === "string" || typeof param === "boolean" || Number.isFinite(param as number),
    );
    return isPlain ? `${sql}\n${JSON.stringify(params)}` : null;
  }
}
