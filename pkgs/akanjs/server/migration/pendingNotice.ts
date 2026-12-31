import { type DatabaseAdaptor, RawDocumentTable } from "akanjs/service";
import type { MigrationRunner } from "./migrationRunner";

/** What a server says at its start of the migrations its database has not been through. */
export class PendingNotice {
  static readonly #namedNum = 5;
  static readonly #command = "bun main.js ops migrate apply";

  /** `arrivals` in development alone: when each migration came into this checkout. */
  static async of(runner: MigrationRunner, database: DatabaseAdaptor, arrivals: Map<string, number> | null = null) {
    const pending = await runner.pending();
    if (!pending.length) return null;
    if (arrivals) return PendingNotice.#inDevelopment(await PendingNotice.#owed(pending, database, arrivals));
    const [first] = pending;
    if (!(await PendingNotice.#hasRows(database))) return null;
    if (pending.length === 1)
      return `1 migration is not applied to this database: ${first}. Rows of an older release may read as empty until it is. Once no older instance runs: ${PendingNotice.#command} ${first}`;
    return `${pending.length} migrations are not applied to this database: ${PendingNotice.#named(pending)}. Rows of an older release may read as empty until they are. Once no older instance runs, oldest first: ${PendingNotice.#command} <id>`;
  }

  static #inDevelopment(pending: string[]) {
    const [first] = pending;
    if (!first) return null;
    const command = `akan migrate ${process.env.AKAN_PUBLIC_APP_NAME ?? "<app>"} apply`;
    if (pending.length === 1)
      return `1 migration is not applied to this database: ${first}. Older rows may read as empty until it is, and it may write over what you type into them. Run ${command} ${first}`;
    return `${pending.length} migrations are not applied to this database: ${PendingNotice.#named(pending)}. Older rows may read as empty until they are, and they may write over what you type into them. Run, oldest first: ${command} <id>`;
  }

  //? A new checkout's own database holds rows after its first start, all written by code that had these migrations.
  static async #owed(pending: string[], database: DatabaseAdaptor, arrivals: Map<string, number>) {
    const cameAt = pending.map((id) => arrivals.get(id) ?? Date.now());
    const oldestAt = await PendingNotice.#oldestRowBefore(database, Math.min(...cameAt));
    return pending.filter((_, idx) => oldestAt < (cameAt[idx] ?? 0));
  }

  //? No index leads by "createdAt", so the oldest row costs a read of the table, and SQLite holds the process meanwhile.
  //? Ids are given out in order: the first of them settles it nearly always where older rows are there at all.
  static async #oldestRowBefore(database: DatabaseAdaptor, before: number) {
    const { dialect } = database;
    let oldestAt = Number.POSITIVE_INFINITY;
    if (!dialect) return oldestAt;
    const connection = database.getConnection();
    const names = await RawDocumentTable.namesIn(connection, dialect);
    for (const [column, order] of [
      [`"createdAt"`, ` ORDER BY "id" LIMIT 1`],
      [`MIN("createdAt")`, ""],
    ])
      for (const name of names) {
        const row = await connection.prepare(`SELECT ${column} AS "at" FROM "${name}"${order}`).get<{ at: unknown }>();
        oldestAt = Math.min(oldestAt, Number(row?.at) || Number.POSITIVE_INFINITY);
        if (oldestAt < before) return oldestAt;
      }
    return oldestAt;
  }

  static #named(pending: string[]) {
    const left = pending.length - PendingNotice.#namedNum;
    const named = pending.slice(0, PendingNotice.#namedNum).join(", ");
    return left > 0 ? `${named} and ${left} more` : named;
  }

  //? Rows newer than a migration are no sign that it has nothing to do: the older release writes on until it is replaced.
  static async #hasRows(database: DatabaseAdaptor) {
    const { dialect } = database;
    if (!dialect) return false;
    const connection = () => database.getConnection();
    for (const name of await RawDocumentTable.namesIn(connection(), dialect))
      if ((await new RawDocumentTable(name, connection, dialect).find(undefined, { limit: 1 })).length) return true;
    return false;
  }
}
