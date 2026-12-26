import type { AkanError } from "akanjs/base";
import type { DocumentSchema } from "akanjs/document";
import { DuplicateKeyError } from "../../duplicateKeyError";
import { ValueTooLongError } from "../../valueTooLongError";
import type { DeclaredIndex, DeclaredIndexes } from "./DeclaredIndexes";
import { PostgresFailure } from "./driver/postgresFailure";
import { SqliteFailure } from "./driver/sqliteFailure";
import { IndexedTexts } from "./IndexedTexts";
import { MEMBER_TABLE_PREFIX } from "./members/types";
import type { QueryCompiler } from "./QueryCompiler";
import type { DuplicateKey, LongValue, SqlDialect } from "./types";

export interface UniqueKeysOptions {
  table: string;
  schema: DocumentSchema;
  dialect: SqlDialect;
  declared: DeclaredIndexes;
  compiler: QueryCompiler;
}

/** Tells what an index of one table refused: a value another row holds, or one too long for it. */
export class UniqueKeys {
  static readonly #refusals = new WeakMap<object, Promise<AkanError>>();
  readonly #table: string;
  readonly #schema: DocumentSchema;
  readonly #dialect: SqlDialect;
  readonly #declared: DeclaredIndexes;
  readonly #compiler: QueryCompiler;
  #indexes: Promise<Map<string, DeclaredIndex>> | null = null;

  constructor({ table, schema, dialect, declared, compiler }: UniqueKeysOptions) {
    this.#table = table;
    this.#schema = schema;
    this.#dialect = dialect;
    this.#declared = declared;
    this.#compiler = compiler;
  }

  async guard<Result>(write: () => Promise<Result>): Promise<Result> {
    try {
      return await write();
    } catch (error) {
      const duplicate = SqliteFailure.duplicateOf(error) ?? PostgresFailure.duplicateOf(error);
      const long = PostgresFailure.longValueOf(error);
      //* A trigger may have written to another table, whose refusal is no answer to this write.
      const table = (duplicate ?? long)?.table ?? this.#table;
      const isOurs = table === this.#table || table.startsWith(`${MEMBER_TABLE_PREFIX}${this.#table}_`);
      if (!isOurs) throw error;
      const refusal = duplicate ? this.#duplicateOf(duplicate) : long ? this.#longOf(long, error) : null;
      if (!refusal) throw error;
      UniqueKeys.#refusals.set(error as object, refusal);
      throw await refusal;
    }
  }

  /** What a guarded write threw in the place of `error`, or `error`. */
  static async told(error: unknown): Promise<unknown> {
    return (await UniqueKeys.#refusals.get(error as object)) ?? error;
  }

  async #duplicateOf({ index, columns }: DuplicateKey) {
    const declared = (await this.#byName()).get(index ?? "");
    const paths = declared?.props.columns.map(({ path }) => path) ?? [];
    const fields = columns ?? paths.filter((path) => path !== "removedAt");
    return new DuplicateKeyError({ model: this.#table, index, fields });
  }

  async #longOf({ index }: LongValue, cause: unknown) {
    const declared = (await this.#byName()).get(index ?? "");
    const held = declared
      ? [declared.props.columns.map(({ path }) => path)]
      : IndexedTexts.pathsOf(this.#schema.indexes);
    const long = held.flatMap((paths) => IndexedTexts.longIn(paths, this.#compiler)).map(({ path }) => path);
    const fields = [...new Set(long.length ? long : held.flat().filter((path) => path !== "removedAt"))];
    return new ValueTooLongError({ model: this.#table, index, fields }, { cause });
  }

  #byName() {
    this.#indexes ??= this.#declared.read().then((indexes) => {
      const names = ({ name, next, aside }: DeclaredIndex) => [name, next, this.#dialect.indexName(aside)];
      return new Map(indexes.flatMap((index) => names(index).map((name) => [name, index] as const)));
    });
    return this.#indexes;
  }
}
