import { textFieldRoles } from "akanjs/constant";
import { searchColumns } from "akanjs/document";
import { DocumentStoreError } from "../../../documentStoreError";
import { descriptorHash, quoteIdent } from "../values";
import { SearchMirror } from "./mirror";
import { DOC_TABLE, type ModelTriggers, type SearchIndexOwner } from "./types";

export const SCOPE_COLUMN = "scope";
export const DOC_COLUMNS = [...textFieldRoles, SCOPE_COLUMN];
export const FTS_COLUMNS = [...searchColumns, SCOPE_COLUMN];
const MIRROR_META_KEY = "search:mirror";

interface FtsTriggerOptions {
  /** Pass over a row the table does not hold yet, whose removal fts5 takes for a broken index. */
  isFilling?: boolean;
  /** Pass over a write that changes none of `columns`. */
  isNarrow?: boolean;
  columns?: readonly string[];
}

/** An fts5 table with `search_doc` as its external content, and the triggers of `search_doc` that keep it. */
export class FtsTable {
  readonly name: string;
  readonly #owner: SearchIndexOwner;
  readonly #triggers: string;

  constructor(owner: SearchIndexOwner, name: string, triggers: string) {
    this.#owner = owner;
    this.name = name;
    this.#triggers = triggers;
  }

  /** None where there is no table. */
  async columns() {
    const rows = await this.#owner
      .getConnection()
      .prepare(`PRAGMA table_info(${quoteIdent(this.name)})`)
      .all<{ name: string }>();
    return rows.map(({ name }) => name);
  }

  /** `isIndexed` where a search asks for the scope as a word of the index: on a column without any it finds no row. */
  async holdsScope(isIndexed = false) {
    const held = await this.columns();
    if (!FTS_COLUMNS.every((column) => held.includes(column))) return false;
    if (!isIndexed) return true;
    const table = await this.#owner
      .getConnection()
      .prepare(`SELECT "sql" FROM "sqlite_master" WHERE "type" = 'table' AND "name" = ?`)
      .get<{ sql: string }>(this.name);
    return !!table && !new RegExp(`\\b${SCOPE_COLUMN}"?\\s+UNINDEXED\\b`, "i").test(table.sql);
  }

  async create(columns: readonly string[], tokenizer: string) {
    try {
      await this.#execute(
        `CREATE VIRTUAL TABLE ${quoteIdent(this.name)} USING fts5(
          ${columns.join(", ")},
          content='${DOC_TABLE}', content_rowid='fid', tokenize='${SearchMirror.sqlString(tokenizer)}')`,
      );
    } catch (error) {
      // An unknown tokenizer or a SQLite without fts5 stays fatal: `q.search()` would otherwise raise per request.
      const message = error instanceof Error ? error.message : String(error);
      throw new DocumentStoreError(
        "searchMisconfigured",
        `Failed to create the search index with tokenizer "${tokenizer}": ${message}. Fix AKAN_SEARCH_TOKENIZER, or set AKAN_SEARCH_ENABLED=0 to run without text search.`,
        { cause: error },
      );
    }
  }

  async drop() {
    await this.dropTriggers();
    await this.#execute(`DROP TABLE IF EXISTS ${quoteIdent(this.name)}`);
  }

  async rename(to: string) {
    if (this.#owner.searchFile) await this.#owner.searchFile.renameTable(this.name, to);
    else await this.#execute(`ALTER TABLE ${quoteIdent(this.name)} RENAME TO ${quoteIdent(to)}`);
  }

  async rebuild() {
    await this.#execute(`INSERT INTO ${quoteIdent(this.name)}(${quoteIdent(this.name)}) VALUES('rebuild')`);
  }

  isIndexed(row: string) {
    return `EXISTS (SELECT 1 FROM ${quoteIdent(`${this.name}_docsize`)} WHERE "id" = ${row}."fid")`;
  }

  /** Indexes the rows of `search_doc` that `where` picks and the table lacks. */
  async index(where: string, params: unknown[]) {
    const cols = FTS_COLUMNS.map(quoteIdent).join(", ");
    await this.#execute(
      `INSERT INTO ${quoteIdent(this.name)}(rowid, ${cols}) SELECT "fid", ${cols} FROM ${quoteIdent(DOC_TABLE)}
         WHERE ${where} AND NOT ${this.isIndexed(quoteIdent(DOC_TABLE))}`,
      params,
    );
  }

  async createTriggers(options?: FtsTriggerOptions) {
    for (const [name, sql] of this.#triggersOf(options))
      await this.#execute(`CREATE TRIGGER IF NOT EXISTS ${quoteIdent(name)} ${sql}`);
  }

  async dropTriggers() {
    for (const [name] of this.#triggersOf()) await this.#execute(`DROP TRIGGER IF EXISTS ${quoteIdent(name)}`);
  }

  /** Whether the triggers were put up for a whole index of these columns; those of a filling one do the same on it. */
  async holdsTriggers() {
    return (await this.#owner.getMeta(MIRROR_META_KEY)) === (await descriptorHash(this.#triggersOf()));
  }

  async noteTriggers() {
    await this.#owner.setMeta(MIRROR_META_KEY, await descriptorHash(this.#triggersOf()));
  }

  #triggersOf({ isFilling = false, isNarrow = false, columns = FTS_COLUMNS }: FtsTriggerOptions = {}): ModelTriggers {
    const cols = columns.map(quoteIdent).join(", ");
    const fts = quoteIdent(this.name);
    const doc = quoteIdent(DOC_TABLE);
    const values = (alias: "new" | "old") => columns.map((col) => `${alias}.${quoteIdent(col)}`).join(", ");
    const removed = `'delete', old."fid", ${values("old")}`;
    const remove = `INSERT INTO ${fts}(${fts}, rowid, ${cols}) ${isFilling ? `SELECT ${removed} WHERE ${this.isIndexed("old")}` : `VALUES(${removed})`}`;
    const insert = `INSERT INTO ${fts}(rowid, ${cols}) VALUES(new."fid", ${values("new")})`;
    const changed = columns.map((col) => `old.${quoteIdent(col)} IS NOT new.${quoteIdent(col)}`).join(" OR ");
    return [
      [`${this.#triggers}_ai`, `AFTER INSERT ON ${doc} BEGIN ${insert}; END`],
      [`${this.#triggers}_ad`, `AFTER DELETE ON ${doc} BEGIN ${remove}; END`],
      [
        `${this.#triggers}_au`,
        `AFTER UPDATE ON ${doc} ${isNarrow ? `WHEN ${changed} ` : ""}BEGIN ${remove}; ${insert}; END`,
      ],
    ];
  }

  async #execute(sql: string, params: unknown[] = []) {
    await this.#owner.getConnection().execute(sql, params);
  }
}
