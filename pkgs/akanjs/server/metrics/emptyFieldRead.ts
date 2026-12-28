import type { StatementPlanner } from "akanjs/service";
import type { AskedRows, FilterWalk, IndexAdvice } from "./filterWalk";

const EMPTY_ROWS =
  /^SEARCH (?:TABLE )?"?([^"\s]+)"? USING (?:COVERING )?INDEX (\S+) \((?:removedAt=\? AND )?<expr>=\?\)$/;
const ONE_VALUE = /^SEARCH (?:TABLE )?"?([^"\s]+)"? USING (?:COVERING )?INDEX (\S+) \((?:removedAt=\? AND )?<expr>=\?/;
const LIVE_TERM = /^\+?"removedAt" IS NULL$/;
const SORTS_ALL = "USE TEMP B-TREE FOR ORDER BY";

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
    const index = this.#indexIn(plan, EMPTY_ROWS);
    const leads = index && (await this.#planner.indexLeads?.(this.#table));
    const asked = leads && this.#walk.asked(params);
    if (!asked) return null;
    const { leaves } = asked;
    const emptied = leaves.find((leaf) => leaf.sql === `${leads.get(index)} IS NULL`);
    if (!emptied?.path) return null;
    const without = await this.#planner.explain(
      sql.replace(emptied.sql, () => `+${emptied.sql}`),
      params,
    );
    const own = leads.get(this.#indexIn(without, ONE_VALUE) ?? "");
    const value = leaves.find((leaf) => leaf.sql === `${own} = ?`);
    if (!value?.path) return null;
    const live = leaves.find((leaf) => LIVE_TERM.test(leaf.sql));
    const rowsOf = (conditions: typeof leaves) => ({
      sql: `FROM "${this.#table}" WHERE ${[...(live ? [live] : []), ...conditions].map((leaf) => leaf.sql).join(" AND ")}`,
      params: conditions.flatMap((leaf) => leaf.params),
    });
    const found = rowsOf([value]);
    const most = EmptyFieldRead.#mostFound;
    const rows = (await this.#planner.rowsOf?.(`SELECT 1 ${found.sql} LIMIT ${most + 1}`, found.params)) ?? most + 1;
    const least = Math.max(EmptyFieldRead.minPassed, rows * EmptyFieldRead.#timesFound);
    if (rows > most || !(await this.#passes(asked, rowsOf([emptied]).sql, least, plan))) return null;
    const key = emptied.path.includes(".") ? `"${emptied.path}"` : emptied.path;
    return { fields: [value.path], emptied: emptied.path, line: `{ where: { ${key}: q.ne(null) } }` };
  }

  #indexIn(plan: readonly string[], read: RegExp) {
    return plan.flatMap((line) => {
      const [, table, index] = read.exec(line) ?? [];
      return index && table === this.#table ? [index] : [];
    })[0];
  }

  /** A page in the order of the index is full once it has its rows, which may be the first ones. */
  async #passes({ where, page }: AskedRows, emptied: string, rows: number, plan: readonly string[]) {
    const isCut = page && !plan.includes(SORTS_ALL);
    const passed = `${emptied}${isCut ? ` ORDER BY ${page.order}` : ""} LIMIT ${rows}`;
    if ((await this.#planner.rowsOf?.(`SELECT 1 ${passed}`, [])) !== rows) return false;
    if (!isCut) return true;
    const filled = `SELECT 1 FROM (SELECT * ${passed}) AS "${this.#table}" WHERE ${where.sql} LIMIT ${page.rows}`;
    return (await this.#planner.rowsOf?.(filled, where.params)) !== page.rows;
  }
}
