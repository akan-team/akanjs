import type { PreparedStatements } from "./PreparedStatements";
import type { AggregateSql, DocumentDatabaseOwner, IndexedAggregate, SqlFrag } from "./types";

/** Reads the one row of a count or a sum, through an index alone where one holds all of it. */
export class AggregateReader {
  readonly #owner: DocumentDatabaseOwner;
  readonly #statements: PreparedStatements;

  constructor(owner: DocumentDatabaseOwner, statements: PreparedStatements) {
    this.#owner = owner;
    this.#statements = statements;
  }

  async first<Row>({ sql, params, isSteady, indexed, matchesNone }: AggregateSql) {
    if (matchesNone) return null;
    const read = async () => await this.#statements.of(sql).get<Row>(...params);
    if (indexed && (await this.#isServed(indexed)))
      return await this.#steadily(indexed, async () => {
        const row = await this.#statements.of(indexed.sql).get<Row & { exact: number }>(...indexed.params);
        return row?.exact ? row : await read();
      });
    return isSteady ? await this.#steadily({ sql, params }, read) : await read();
  }

  async #steadily<Row>({ sql, params }: SqlFrag, read: () => Promise<Row>) {
    return this.#owner.readSteady ? await this.#owner.readSteady(sql, params, read) : await read();
  }

  /** Whether an index holds all that is read, and leads to the rows where the statement it stands for has one that does. */
  async #isServed({ reads }: IndexedAggregate) {
    for (const { sql, plain } of reads) {
      if (!(await this.#owner.readsIndexOnly?.(sql))) return false;
      if (!(await this.#owner.narrowsByIndex?.(sql)) && (await this.#owner.narrowsByIndex?.(plain))) return false;
    }
    return true;
  }
}
