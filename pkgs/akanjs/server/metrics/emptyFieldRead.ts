import type { StatementPlanner } from "akanjs/service";
import type { AskedLeaf, AskedRows, FilterWalk, IndexAdvice } from "./filterWalk";

interface IndexRead {
  readonly name: string;
  /** Whether the index begins with `removedAt`: any other leads to the removed rows as well. */
  readonly isLive: boolean;
}

const EMPTY_ROWS =
  /^SEARCH (?:TABLE )?"?([^"\s]+)"? USING (?:COVERING )?INDEX (\S+) \((removedAt=\? AND )?<expr>=\?\)$/;
const ONE_VALUE = /^SEARCH (?:TABLE )?"?([^"\s]+)"? USING (?:COVERING )?INDEX (\S+) \((removedAt=\? AND )?<expr>=\?/;
const SORTS_ALL = "USE TEMP B-TREE FOR ORDER BY";
//? Rows of one moment are sorted by their id, which would have a look read all of an import.
const LAST_BY_ID = /, "id" (?:ASC|DESC)$/;

/**
 * A filter SQLite reads by the rows that leave a field empty, where the index of another field leads to few. It has one
 * mean for all values of a field, and takes "is empty" for one of them.
 */
export class EmptyFieldRead {
  /** The rows such a read passes before it is worth a word. */
  static readonly minPassed = 1_000;
  static readonly #timesFound = 4;
  static readonly #mostFound = 2_500;
  readonly #walk: FilterWalk;
  readonly #table: string;
  readonly #planner: StatementPlanner;

  constructor(walk: FilterWalk, table: string, planner: StatementPlanner) {
    this.#walk = walk;
    this.#table = table;
    this.#planner = planner;
  }

  async advice(sql: string, plan: readonly string[], params: readonly unknown[]): Promise<IndexAdvice | null> {
    const taken = this.#readIn(plan, EMPTY_ROWS);
    const leads = taken && (await this.#planner.indexLeads?.(this.#table));
    const asked = leads && this.#walk.asked(params);
    if (!asked) return null;
    const emptied = asked.leaves.find((leaf) => leaf.sql === `${leads.get(taken.name)} IS NULL`);
    if (!emptied?.path || this.#planner.keepsIndex?.(this.#table, emptied.path)) return null;
    const without = await this.#planner.explain(
      sql.replace(emptied.sql, () => `+${emptied.sql}`),
      params,
    );
    const own = this.#readIn(without, ONE_VALUE);
    const value = asked.leaves.find((leaf) => own && leaf.sql === `${leads.get(own.name)} = ?`);
    if (!own || !value?.path) return null;
    const most = EmptyFieldRead.#mostFound;
    const found = await this.#rowsOf(`SELECT 1 ${this.#rowsBy(own, value)} LIMIT ${most + 1}`, value.params);
    const least = Math.max(EmptyFieldRead.minPassed, found * EmptyFieldRead.#timesFound);
    if (found > most || !(await this.#passes(asked, this.#rowsBy(taken, emptied), least, plan))) return null;
    const key = emptied.path.includes(".") ? `"${emptied.path}"` : emptied.path;
    return { fields: [value.path], emptied: emptied.path, line: `{ where: { ${key}: q.ne(null) } }` };
  }

  #readIn(plan: readonly string[], read: RegExp): IndexRead | undefined {
    return plan.flatMap((line) => {
      const [, table, name, live] = read.exec(line) ?? [];
      return name && table === this.#table ? [{ name, isLive: !!live }] : [];
    })[0];
  }

  /** The entries the index is read through for `leaf`: SQLite may take no other, so a LIMIT bounds what it reads. */
  #rowsBy({ name, isLive }: IndexRead, leaf: AskedLeaf) {
    return `FROM "${this.#table}" INDEXED BY "${name}" WHERE ${isLive ? `"removedAt" IS NULL AND ` : ""}${leaf.sql}`;
  }

  async #rowsOf(sql: string, params: readonly unknown[]) {
    return (await this.#planner.rowsOf?.(sql, params)) ?? 0;
  }

  /** A page in the order of the index is full once it has its rows, which may be the first ones. */
  async #passes({ where, page }: AskedRows, emptied: string, rows: number, plan: readonly string[]) {
    const isCut = page && !plan.includes(SORTS_ALL);
    const order = isCut && page.order ? ` ORDER BY ${page.order.replace(LAST_BY_ID, "")}` : "";
    const passed = `${emptied}${order} LIMIT ${rows}`;
    if ((await this.#rowsOf(`SELECT 1 ${passed}`, [])) < rows) return false;
    if (!isCut) return true;
    const filled = `SELECT 1 FROM (SELECT * ${passed}) AS "${this.#table}" WHERE ${where.sql} LIMIT ${page.rows}`;
    return (await this.#rowsOf(filled, where.params)) < page.rows;
  }
}
