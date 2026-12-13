import type { AkanSqlClient } from "./types";

export class MetaTable {
  readonly #connection: () => AkanSqlClient;
  readonly #param: (position: number) => string;
  constructor(connection: () => AkanSqlClient, param: (position: number) => string) {
    this.#connection = connection;
    this.#param = param;
  }

  async get(key: string) {
    const row = await this.#connection()
      .prepare(`SELECT "value" FROM "_akan_meta" WHERE "key" = ${this.#param(1)}`)
      .get<{ value: string }>(key);
    return row?.value;
  }

  async set(key: string, value: string) {
    await this.#connection()
      .prepare(
        `INSERT INTO "_akan_meta" ("key", "value", "updatedAt") VALUES (${this.#param(1)}, ${this.#param(2)}, ${this.#param(3)}) ON CONFLICT("key") DO UPDATE SET "value" = excluded."value", "updatedAt" = excluded."updatedAt"`,
      )
      .run(key, value, Date.now());
  }

  async list(prefix: string) {
    return await this.#connection()
      .prepare(`SELECT "key", "value" FROM "_akan_meta" WHERE substr("key", 1, ${this.#param(1)}) = ${this.#param(2)}`)
      .all<{ key: string; value: string }>(prefix.length, prefix);
  }

  async delete(key: string) {
    await this.#connection()
      .prepare(`DELETE FROM "_akan_meta" WHERE "key" = ${this.#param(1)}`)
      .run(key);
  }
}
