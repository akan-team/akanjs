import { LoopTurn } from "../../loopTurn";
import { IndexRead } from "./IndexRead";
import { ListRace, type ListReferee } from "./ListRace";
import type { QueryScope } from "./QueryScope";
import type { AkanSqlStatement, DocumentDatabaseOwner, SqlFrag } from "./types";
import type { ValueLook } from "./ValueLook";

type ListQuery = ReturnType<QueryScope["listQuery"]>;

interface ListReaderOptions {
  owner: DocumentDatabaseOwner;
  look: ValueLook;
  prepare: (sql: string) => AkanSqlStatement;
}

export class ListReader implements ListReferee {
  readonly #owner: DocumentDatabaseOwner;
  readonly #look: ValueLook;
  readonly #prepare: ListReaderOptions["prepare"];

  constructor({ owner, look, prepare }: ListReaderOptions) {
    this.#owner = owner;
    this.#look = look;
    this.#prepare = prepare;
  }

  async narrows(sql: string) {
    return (await this.#owner.narrowsByIndex?.(sql)) ?? false;
  }

  async first<Row>(sql: string, params: unknown[]) {
    return await this.#prepare(sql).get<Row>(...params);
  }

  async read<Row>(columns: string, query: ListQuery): Promise<Row[]> {
    const { race } = query;
    try {
      return await this.#rowsOf<Row>(columns, query);
    } catch (error) {
      if (!(race instanceof ListRace) || !IndexRead.isRefused(error)) throw error;
      race.refuse();
      return await this.#rowsOf<Row>(columns, { ...query, race: null });
    }
  }

  async #rowsOf<Row>(columns: string, { race, deep, matchesNone, looked, ...plain }: ListQuery): Promise<Row[]> {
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
    const selected = ({ sql, params }: SqlFrag) => ({ sql: `SELECT ${columns} ${sql}`, params });
    return await this.#look.read(
      selected({ sql: tail, params: args }),
      settled ? null : looked && { ...looked, of: (table, until) => selected(looked.of(table, until)) },
      async ({ sql, params }) => await this.#prepare(sql).all<Row>(...params),
      (rows) => rows.length >= (looked?.page?.size ?? 0),
    );
  }

  /** A long list lets the event loop go round on the way. */
  map<Row, Mapped>(rows: Row[], each: (row: Row) => Mapped) {
    return LoopTurn.map(rows, each, () => !!this.#owner.transactionKey?.());
  }
}
