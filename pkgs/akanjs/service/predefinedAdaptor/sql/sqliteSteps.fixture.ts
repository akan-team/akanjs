import { dlopen, FFIType, type Pointer, ptr, read } from "bun:ffi";
import type { SentQuery } from "./sentStatements.fixture";

const { ptr: pointer, i32, i64, f64, cstring } = FFIType;
const calls = {
  sqlite3_open_v2: { args: [pointer, pointer, i32, pointer], returns: i32 },
  sqlite3_exec: { args: [pointer, pointer, pointer, pointer, pointer], returns: i32 },
  sqlite3_prepare_v2: { args: [pointer, pointer, i32, pointer, pointer], returns: i32 },
  sqlite3_bind_text: { args: [pointer, i32, pointer, i32, i64], returns: i32 },
  sqlite3_bind_double: { args: [pointer, i32, f64], returns: i32 },
  sqlite3_step: { args: [pointer], returns: i32 },
  sqlite3_stmt_status: { args: [pointer, i32, i32], returns: i32 },
  sqlite3_finalize: { args: [pointer], returns: i32 },
  sqlite3_close: { args: [pointer], returns: i32 },
  sqlite3_errmsg: { args: [pointer], returns: cstring },
} as const;
const libraries: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "/usr/lib/libsqlite3.dylib",
  linux: "libsqlite3.so.0",
};
const load = () => {
  try {
    return dlopen(libraries[process.platform] ?? "", calls).symbols;
  } catch {
    return null;
  }
};
const sqlite = load();
const [ROW, DONE, READ_WRITE, STEPS] = [100, 101, 2, 4];

/**
 * What a statement costs in steps of SQLite's own machine, the same at each run. bun:sqlite does not tell them, so the
 * SQLite of the system is asked, on a file nothing else has open: closing it would drop the locks of the other one.
 */
export class SqliteSteps {
  static readonly isAvailable = !!sqlite;
  readonly #lib = sqlite as NonNullable<typeof sqlite>;
  readonly #slot = new BigUint64Array(1);
  readonly #db: Pointer;

  constructor(file: string) {
    this.#lib.sqlite3_open_v2(ptr(SqliteSteps.#text(file)), ptr(this.#slot), READ_WRITE, null);
    this.#db = read.ptr(ptr(this.#slot)) as Pointer;
  }

  /** Of all of `statements`, whose writes are taken back. */
  of(statements: SentQuery[]) {
    this.#lib.sqlite3_exec(this.#db, ptr(SqliteSteps.#text("BEGIN")), null, null, null);
    const steps = statements.reduce((sum, statement) => sum + this.#stepsOf(statement), 0);
    this.#lib.sqlite3_exec(this.#db, ptr(SqliteSteps.#text("ROLLBACK")), null, null, null);
    return steps;
  }

  #stepsOf({ sql, params }: SentQuery) {
    const lib = this.#lib;
    const isPrepared = !lib.sqlite3_prepare_v2(this.#db, ptr(SqliteSteps.#text(sql)), -1, ptr(this.#slot), null);
    if (!isPrepared) throw new Error(`${lib.sqlite3_errmsg(this.#db)}: ${sql}`);
    const statement = read.ptr(ptr(this.#slot)) as Pointer;
    for (const [idx, value] of params.entries())
      if (typeof value === "string") lib.sqlite3_bind_text(statement, idx + 1, ptr(SqliteSteps.#text(value)), -1, -1n);
      else if (value !== null) lib.sqlite3_bind_double(statement, idx + 1, Number(value));
    let last = ROW;
    while (last === ROW) last = lib.sqlite3_step(statement);
    const steps = lib.sqlite3_stmt_status(statement, STEPS, 0);
    lib.sqlite3_finalize(statement);
    if (last !== DONE) throw new Error(`${lib.sqlite3_errmsg(this.#db)}: ${sql}`);
    return steps;
  }

  close() {
    this.#lib.sqlite3_close(this.#db);
  }

  static #text(value: string) {
    return Buffer.from(`${value}\0`);
  }
}
