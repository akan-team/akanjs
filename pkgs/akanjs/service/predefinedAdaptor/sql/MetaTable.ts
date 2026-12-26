import type { AkanSqlClient } from "./types";

export class MetaTable {
  readonly #connection: () => AkanSqlClient;
  readonly #param: (position: number) => string;
  readonly #key: string;
  /** `bytewise` is the collation that sorts by character code, in which the keys of a prefix are one range. */
  constructor(connection: () => AkanSqlClient, param: (position: number) => string, bytewise: "BINARY" | "C") {
    this.#connection = connection;
    this.#param = param;
    this.#key = `"key" COLLATE "${bytewise}"`;
  }

  /** Takes the key. */
  get reading() {
    return `SELECT "value" FROM "_akan_meta" WHERE "key" = ${this.#param(1)}`;
  }

  /** Takes the key, the value and the time. */
  get writing() {
    return `INSERT INTO "_akan_meta" ("key", "value", "updatedAt") VALUES (${this.#param(1)}, ${this.#param(2)}, ${this.#param(3)}) ON CONFLICT("key") DO UPDATE SET "value" = excluded."value", "updatedAt" = excluded."updatedAt"`;
  }

  async get(key: string) {
    const row = await this.#connection().prepare(this.reading).get<{ value: string }>(key);
    return row?.value;
  }

  async set(key: string, value: string) {
    await this.#connection().prepare(this.writing).run(key, value, Date.now());
  }

  async list(prefix: string) {
    const past = `${prefix.slice(0, -1)}${String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1)}`;
    return await this.#connection()
      .prepare(
        `SELECT "key", "value" FROM "_akan_meta" WHERE ${this.#key} >= ${this.#param(1)} AND ${this.#key} < ${this.#param(2)}`,
      )
      .all<{ key: string; value: string }>(prefix, past);
  }

  async delete(key: string) {
    await this.#connection()
      .prepare(`DELETE FROM "_akan_meta" WHERE "key" = ${this.#param(1)}`)
      .run(key);
  }
}
