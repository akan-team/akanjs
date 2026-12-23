import { SteadyCounts } from "./SteadyCounts";

export interface SteadyAnswer {
  at: string | null;
  row: string | null;
}

/** `SteadyCounts` on Postgres, which one statement asks for the count and for whether the last one still holds. */
export class PostgresSteadyCounts {
  static readonly #limit = 256;
  //? A snapshot names every transaction whose rows it leaves out, so two that read alike hold the same rows. A standby
  //? leaves its running ones out of the text; and a server that took over may give out the same numbers again.
  static readonly #at = `CASE WHEN pg_is_in_recovery() THEN NULL ELSE pg_postmaster_start_time()::text || ' ' || pg_current_snapshot()::text END`;
  readonly #ask: (sql: string, params: readonly unknown[], at: string, text: string) => Promise<SteadyAnswer>;
  readonly #costlyMs: number;
  readonly #costly = new Set<string>();
  readonly #kept = new Map<string, { at: string; row: unknown }>();

  constructor(
    ask: (sql: string, params: readonly unknown[], at: string, text: string) => Promise<SteadyAnswer>,
    costlyMs = 1,
  ) {
    this.#ask = ask;
    this.#costlyMs = costlyMs;
  }

  /** `sql` asked together with whether anything was committed since `at`, the statement's first parameter. */
  static textOf(sql: string) {
    return `SELECT "now"."at", CASE WHEN "now"."at" = ? THEN NULL ELSE (SELECT row_to_json("read")::text FROM (${sql}) AS "read") END AS "row" FROM (SELECT ${PostgresSteadyCounts.#at} AS "at") AS "now"`;
  }

  async read<T>(sql: string, params: readonly unknown[], read: () => Promise<T>): Promise<T> {
    if (!this.#costly.has(sql)) return await this.#timed(sql, read);
    const key = SteadyCounts.keyOf(sql, params);
    if (key === null) return await read();
    const kept = this.#kept.get(key);
    const { at, row } = await this.#ask(sql, params, kept?.at ?? "", PostgresSteadyCounts.textOf(sql));
    if (row === null) return kept?.row as T;
    const result = JSON.parse(row) as T;
    if (at === null) return result;
    if (this.#kept.size >= PostgresSteadyCounts.#limit) this.#kept.clear();
    this.#kept.set(key, { at, row: result });
    return result;
  }

  /** For a closed connection: a server back from a crash gives a lost transaction's number to another one. */
  forget() {
    this.#kept.clear();
  }

  async #timed<T>(sql: string, read: () => Promise<T>): Promise<T> {
    const startedAt = performance.now();
    const result = await read();
    if (performance.now() - startedAt < this.#costlyMs) return result;
    if (this.#costly.size >= PostgresSteadyCounts.#limit) this.#costly.clear();
    this.#costly.add(sql);
    return result;
  }
}
