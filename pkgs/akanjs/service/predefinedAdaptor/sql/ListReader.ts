import { LoopTurn } from "../../loopTurn";
import type { ListReferee } from "./ListRace";
import type { QueryScope } from "./QueryScope";
import type { AkanSqlStatement, DocumentDatabaseOwner } from "./types";

interface ListReaderOptions {
  owner: DocumentDatabaseOwner;
  prepare: (sql: string) => AkanSqlStatement;
}

export class ListReader implements ListReferee {
  readonly #owner: DocumentDatabaseOwner;
  readonly #prepare: ListReaderOptions["prepare"];

  constructor({ owner, prepare }: ListReaderOptions) {
    this.#owner = owner;
    this.#prepare = prepare;
  }

  async narrows(sql: string) {
    return (await this.#owner.narrowsByIndex?.(sql)) ?? false;
  }

  async first<Row>(sql: string, params: unknown[]) {
    return await this.#prepare(sql).get<Row>(...params);
  }

  async read<Row>(columns: string, { race, deep, matchesNone, ...plain }: ReturnType<QueryScope["listQuery"]>) {
    if (matchesNone) return [];
    const known = race && "filled" in race && !deep ? race : null;
    const page = known?.filled();
    if (known && page) {
      const rows = await this.#prepare(`SELECT ${columns} ${page.tail}`).all<Row>(...page.args);
      if (rows.length === page.rows) return rows;
      known.forget();
    }
    const settled = await race?.settle(this);
    if (settled?.isWalk !== false && deep && (await this.#owner.readsIndexOnly?.(deep.walk)))
      return await this.#prepare(`${deep.head} SELECT ${columns} ${deep.tail}`).all<Row>(...deep.args);
    const { tail, args } = settled ?? plain;
    return await this.#prepare(`SELECT ${columns} ${tail}`).all<Row>(...args);
  }

  /** A long list lets the event loop go round on the way. */
  map<Row, Mapped>(rows: Row[], each: (row: Row) => Mapped) {
    return LoopTurn.map(rows, each, () => !!this.#owner.transactionKey?.());
  }
}
