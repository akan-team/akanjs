import { DuplicateKeyError } from "../../duplicateKeyError";
import type { DeclaredIndexes } from "./DeclaredIndexes";
import { PostgresFailure } from "./driver/postgresFailure";
import { SqliteFailure } from "./driver/sqliteFailure";
import type { SqlDialect } from "./types";

export interface UniqueKeysOptions {
  table: string;
  dialect: SqlDialect;
  declared: DeclaredIndexes;
}

/** Tells what a unique index of one table refused, the same way for either driver. */
export class UniqueKeys {
  readonly #table: string;
  readonly #dialect: SqlDialect;
  readonly #declared: DeclaredIndexes;
  #fields: Promise<Map<string, string[]>> | null = null;

  constructor({ table, dialect, declared }: UniqueKeysOptions) {
    this.#table = table;
    this.#dialect = dialect;
    this.#declared = declared;
  }

  async guard<Result>(write: () => Promise<Result>): Promise<Result> {
    try {
      return await write();
    } catch (error) {
      const duplicate = SqliteFailure.duplicateOf(error) ?? PostgresFailure.duplicateOf(error);
      //* A trigger may have written to another table, whose refusal is no answer to this write.
      if (!duplicate || (duplicate.table && duplicate.table !== this.#table)) throw error;
      const { index, columns } = duplicate;
      this.#fields ??= this.#fieldsByIndex();
      const fields = columns ?? (await this.#fields).get(index ?? "") ?? [];
      throw new DuplicateKeyError({ model: this.#table, index, fields });
    }
  }

  async #fieldsByIndex() {
    const fields = new Map<string, string[]>();
    for (const { name, next, aside, props } of await this.#declared.read()) {
      const paths = props.columns.map(({ path }) => path).filter((path) => path !== "removedAt");
      for (const each of [name, next, this.#dialect.indexName(aside)]) fields.set(each, paths);
    }
    return fields;
  }
}
