import type { AkanSqlClient, AkanSqlStatement, DocumentDatabaseOwner, PrepareOptions } from "./types";

export class PreparedStatements {
  static readonly #maxPerConnection = 128;
  readonly #owner: Pick<DocumentDatabaseOwner, "getConnection">;
  // Keyed by connection too: inside a transaction a statement bound to the pool would run outside it.
  readonly #statements = new WeakMap<AkanSqlClient, Map<string, AkanSqlStatement>>();

  constructor(owner: Pick<DocumentDatabaseOwner, "getConnection">) {
    this.#owner = owner;
  }

  of(sql: string, { isForWrite = false }: PrepareOptions = {}): AkanSqlStatement {
    const connection = this.#owner.getConnection();
    const key = isForWrite ? `${sql} for write` : sql;
    const cache = this.#statements.getOrInsertComputed(connection, () => new Map<string, AkanSqlStatement>());
    const cached = cache.get(key);
    if (cached) return cached;
    // Keep the cache bounded; list/find query shapes repeat heavily, while ad-hoc filters should not grow forever.
    if (cache.size >= PreparedStatements.#maxPerConnection) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    const stmt = connection.prepare(sql, { isForWrite });
    cache.set(key, stmt);
    return stmt;
  }
}
