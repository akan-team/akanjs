import { type DatabaseAdaptor, RawDocumentTable } from "akanjs/service";
import type { MigrationRunner } from "./migrationRunner";

/** What a server says at its start of the migrations its database has not been through. */
export class PendingNotice {
  static readonly #namedNum = 5;
  static readonly #command = "bun main.js ops migrate apply";

  static async of(runner: MigrationRunner, database: DatabaseAdaptor) {
    const pending = await runner.pending();
    const [first] = pending;
    if (!first || !(await PendingNotice.#hasRows(database))) return null;
    if (pending.length === 1)
      return `1 migration is not applied to this database: ${first}. Rows of an older release may read as empty until it is. Once no older instance runs: ${PendingNotice.#command} ${first}`;
    return `${pending.length} migrations are not applied to this database: ${PendingNotice.#named(pending)}. Rows of an older release may read as empty until they are. Once no older instance runs, oldest first: ${PendingNotice.#command} <id>`;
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
