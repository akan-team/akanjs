import { type DocumentQuery, documentQueryHelper } from "akanjs/document";
import { FilterParts } from "./FilterParts";
import type { ListRoutes } from "./ListRoutes";
import type { MemberRoutes } from "./members/MemberRoutes";
import { MEMBER_ID } from "./members/types";
import { RowPace } from "./RowPace";
import type { DocumentDatabaseOwner, SqlFrag } from "./types";
import { quoteIdent } from "./values";

interface IdLooksOptions {
  owner: DocumentDatabaseOwner;
  table: string;
  indexes: ListRoutes;
  sides: MemberRoutes;
}

interface FewRows {
  keys: (string | number)[];
  isById: boolean;
}

interface Narrowed extends SqlFrag {
  /** Whether `sql` answers the id of a row, or its rowid. */
  isById: boolean;
}

interface ListedIds {
  ids: string[];
  /** What is left of the filter to test on each of them. */
  rest: DocumentQuery;
}

/** Finds the ids of the rows a filter may match, each once: an update may leave its rows in the filter. */
export class IdLooks {
  //? Without an index each look of a purge passes the whole table, so one look serves many batches.
  static readonly foundRows = 10_000;
  static readonly #leastPassed = 100;
  static readonly #readAtOnce = 1000;
  readonly #owner: DocumentDatabaseOwner;
  readonly #table: string;
  readonly #indexes: ListRoutes;
  readonly #sides: MemberRoutes;

  constructor({ owner, table, indexes, sides }: IdLooksOptions) {
    this.#owner = owner;
    this.#table = quoteIdent(table);
    this.#indexes = indexes;
    this.#sides = sides;
  }

  /** The ids a filter lists itself, which nothing has to look for. */
  static listedIn(query: DocumentQuery): ListedIds | null {
    const parts = FilterParts.of(query);
    for (const part of parts) {
      if (!("path" in part) || part.path !== "id" || !["eq", "oneOf"].includes(part.node.op)) continue;
      const ids: unknown[] = Array.isArray(part.node.value) ? part.node.value : [part.node.value];
      if (!ids.every((id) => typeof id === "string")) continue;
      const others = parts.filter((other) => other !== part);
      return { ids: [...new Set(ids)], rest: documentQueryHelper.all(...others.map((other) => other.query)) };
    }
    return null;
  }

  async *inOrder({ sql, params }: SqlFrag): AsyncGenerator<string[]> {
    const statement = `SELECT "id" FROM ${this.#table} WHERE (${sql}) AND "id" > ? ORDER BY "id" LIMIT ${IdLooks.foundRows}`;
    for (let ids = await this.#idsOf(statement, [...params, ""]); ids.length;) {
      yield ids;
      if (ids.length < IdLooks.foundRows) return;
      ids = await this.#idsOf(statement, [...params, ids[ids.length - 1]]);
    }
  }

  /** For SQLite, which holds the event loop during a look: none of these passes more than `foundRows` rows. */
  async *inTurns(query: DocumentQuery, tested: SqlFrag, isLive: boolean): AsyncGenerator<string[]> {
    const few = isLive ? await this.#fewOf(query) : null;
    if (few) yield* this.#idsOfFew(few);
    else yield* this.#alongIds(tested);
  }

  /** Every row an index leaves of the filter, where there are not more than one look takes. */
  async #fewOf(query: DocumentQuery): Promise<FewRows | null> {
    for await (const { sql, params, isById } of this.#narrowed(query)) {
      const statement = this.#prepare(`${sql} LIMIT ${IdLooks.foundRows + 1}`);
      const found = await statement.all<{ key: string | number }>(...params);
      if (found.length <= IdLooks.foundRows) return { keys: [...new Set(found.map(({ key }) => key))], isById };
    }
    return null;
  }

  //? An index holds rowids. The ids are in the rows, which a large table reads from the disk one by one. A VACUUM
  //? between two pieces moves no rowid of a table with a text primary key.
  async *#idsOfFew({ keys, isById }: FewRows): AsyncGenerator<string[]> {
    for (let at = 0; at < keys.length; at += IdLooks.#readAtOnce) {
      const piece = keys.slice(at, at + IdLooks.#readAtOnce);
      const sql = `SELECT "id" FROM ${this.#table} WHERE rowid IN (SELECT "value" FROM json_each(?))`;
      yield isById ? piece.map(String) : await this.#idsOf(sql, [JSON.stringify(piece)]);
    }
  }

  /**
   * What SQLite reads in an index alone, and without passing an entry that is not in the answer. The rest of the
   * filter is left out, or it would be tested on every row the index gives before the statement returns.
   */
  async *#narrowed(query: DocumentQuery): AsyncGenerator<Narrowed> {
    const sides = this.#sides.of(query)?.branches ?? [];
    if (sides.length && sides.every(({ side }) => side))
      yield {
        sql: sides
          .map(({ side, held }) => `SELECT ${MEMBER_ID} AS "key" FROM ${quoteIdent(side ?? "")} WHERE ${held.sql}`)
          .join(" UNION ALL "),
        params: sides.flatMap(({ held }) => held.params),
        isById: true,
      };
    for (const { held, known, terms } of this.#indexes.besides(query, new Set(), {})?.narrow ?? []) {
      const sql = `SELECT rowid AS "key" FROM ${this.#table} WHERE ${held.sql}`;
      //? The plan does not tell whether an index of part of the rows was taken, or its condition is tested on each.
      if (!known && (await this.#owner.narrowsByIndex?.(sql, terms))) yield { sql, params: held.params, isById: false };
    }
  }

  //? SQLite's planner sorts every match again for each look `inOrder` takes: 44 s for 450,000 of a million rows, which
  //? this walk passes in 1.5.
  async *#alongIds({ sql, params }: SqlFrag) {
    const rows = `SELECT "id" FROM ${this.#table} WHERE "id" > ?`;
    //? Measured: 10,000 rows of 200 characters are passed in 12 ms, and long ones in more than ten times that.
    const pace = new RowPace({ most: IdLooks.foundRows, least: IdLooks.#leastPassed });
    for (let from = ""; ;) {
      const [to] = await this.#idsOf(`${rows} ORDER BY "id" LIMIT 1 OFFSET ?`, [from, pace.rows - 1]);
      const until = to === undefined ? { sql: "", params: [] } : { sql: ` AND "id" <= ?`, params: [to] };
      const statement = this.#prepare(`${rows}${until.sql} AND ${sql} ORDER BY "id"`);
      const found = await statement.all<{ id: string }>(from, ...until.params, ...params);
      pace.took(statement.heldMs);
      yield found.map(({ id }) => id);
      if (to === undefined) return;
      from = to;
    }
  }

  #prepare(sql: string) {
    return this.#owner.getConnection().prepare(sql);
  }

  async #idsOf(sql: string, params: unknown[]) {
    const rows = await this.#prepare(sql).all<{ id: string }>(...params);
    return rows.map(({ id }) => id);
  }
}
