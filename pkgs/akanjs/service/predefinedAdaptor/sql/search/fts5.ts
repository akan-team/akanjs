import type { ConstantModel } from "akanjs/constant";
import { type DatabaseModel, type SearchColumn, searchColumns } from "akanjs/document";
import type { IndexedRows, SearchFound, SqlFrag } from "../types";
import { jsonPath, quoteIdent } from "../values";
import { BackfillPace } from "./backfillPace";
import { FtsReplacement } from "./ftsReplacement";
import { DOC_COLUMNS, FTS_COLUMNS, FtsTable, SCOPE_COLUMN } from "./ftsTable";
import { type MirrorSegment, SearchMirror } from "./mirror";
import { SearchScope } from "./scope";
import {
  DOC_TABLE,
  FTS_TABLE,
  type ModelTriggers,
  type RowIndexer,
  type SearchColumns,
  type SearchEngine,
  type SearchIndexOwner,
  type SearchQuery,
} from "./types";

// fts5 appends a segment per write and never merges on its own; `merge` does bounded work per call, so it is safe on a
// timer, where `optimize` rewrites the whole index.
const MERGE_PAGES = 64;
// bm25 looks at every phrase of the expression for every hit: 40 values still save two thirds, 400 double the time.
const MAX_SCOPE_TOKENS = 64;
const MAX_SCOPE_TESTS = 8;
//? Scoring 180,000 matches takes 440 ms and these 43, and among so many the best scores are shared by thousands.
const MOST_SCORED = 20_000;
//? Passing over a match beside them takes a tenth of the time that finding its row does, and each of them about half.
const FEW_ROWS = 1000;
//* Sorts a row that has no score behind every one that has: those of bm25 stay far below it.
const PAST_SCORES = Number.MAX_SAFE_INTEGER;

/** The SQLite index: an fts5 table with `search_doc` as its external content. */
export class Fts5SearchEngine implements SearchEngine {
  readonly backfillLock = "";
  readonly unindexed = "+";
  //? `length` loads each text to count it: 200 long ones take 70 ms. `octet_length` reads the head of the row alone, but
  //? came with SQLite 3.43, and on macOS Bun takes the SQLite of the system.
  rowSize = `length("_doc")`;
  sizesAtOnce = 200;
  //? A process that waits in SQLite's own `busy_timeout`, as one of 4.0.0 does, looks every 100 ms.
  readonly backfillRestMs = 100;
  readonly merges = true;
  readonly #owner: SearchIndexOwner;
  readonly #tokenizer: string;
  // A trigram index would hold a scope as dozens of runs shared with every other scope, dearer to meet than to skip; an
  // option naming what a token is made of may leave none of it.
  readonly #indexesScope: boolean;
  readonly #table: FtsTable;
  #lengthOf = "length";
  readonly replacement: FtsReplacement;

  constructor(owner: SearchIndexOwner, tokenizer: string) {
    this.#owner = owner;
    this.#tokenizer = tokenizer;
    this.#indexesScope =
      /^\s*(porter\s+)?(unicode61|ascii)\b/.test(tokenizer) && !/categories|separators/.test(tokenizer);
    this.#table = new FtsTable(owner, FTS_TABLE, DOC_TABLE);
    this.replacement = new FtsReplacement(owner, this.#table, {
      columns: this.#ftsColumns(),
      tokenizer,
      //* Measured: 0.2 to 0.8 bytes for one of a text cut into words, 1.5 to 3 for one cut into trigrams.
      bytesPerByte: /^\s*trigram\b/.test(tokenizer) ? 3 : 1,
      lengthOf: () => this.#lengthOf,
    });
  }

  /** Quotes every term: a raw `-`, `:`, `*`, `"` or trailing `AND` is fts5 syntax that raises instead of matching. */
  static matchExpression(
    text: string,
    { prefix = false, columns }: { prefix?: boolean; columns?: readonly SearchColumn[] } = {},
  ) {
    const terms = text.split(/\s+/).filter(Boolean);
    if (!terms.length) return null;
    const expression = terms
      .map((term, idx) => {
        const isOpen = prefix && (idx === terms.length - 1 || SearchMirror.takesEnding(term));
        return `"${term.replaceAll('"', '""')}"${isOpen ? "*" : ""}`;
      })
      .join(" ");
    // A column filter binds tighter than the implicit AND; unparenthesised it would scope only the first term.
    return columns?.length ? `{${columns.join(" ")}} : (${expression})` : expression;
  }

  schemaDescriptor() {
    return { doc: DOC_COLUMNS, columns: this.#ftsColumns(), tokenizer: this.#tokenizer };
  }

  async ensureSchema(current: boolean, hash: string) {
    const conn = this.#owner.getConnection();
    await conn.execute(
      `CREATE TABLE IF NOT EXISTS ${quoteIdent(DOC_TABLE)} (
        "fid" INTEGER PRIMARY KEY AUTOINCREMENT,
        "ref" TEXT NOT NULL,
        "refId" TEXT NOT NULL,
        ${DOC_COLUMNS.map((column) => `${quoteIdent(column)} TEXT NOT NULL DEFAULT ''`).join(",\n        ")},
        UNIQUE("ref", "refId")
      )`,
    );
    if (await this.#hasFunction("octet_length")) {
      this.#lengthOf = "octet_length";
      this.rowSize = `octet_length("_doc")`;
      this.sizesAtOnce = 5000;
    }
    const held = await this.#table.columns();
    // A matching hash is no proof the table exists: a boot that failed on the create keeps the previous hash.
    if (current && held.length) {
      await this.replacement.drop();
      await this.#ensureMirrorTriggers();
      return { gained: [] };
    }
    const added = await this.#addMissingDocColumns();
    if (held.length && !(await this.#isOneStep())) return { gained: added, room: await this.replacement.open(hash) };
    await this.replacement.drop();
    // Mirror triggers drop first: left up, a failed create makes every indexed write raise "no such table"; down,
    // `rebuild` still recovers it all.
    await this.#table.drop();
    await this.#table.create(this.#ftsColumns(), this.#tokenizer);
    await this.#ensureMirrorTriggers({ resync: false });
    await this.#table.rebuild();
    return { gained: added };
  }

  async rowIndexer(): Promise<RowIndexer> {
    const isReplaced = await this.replacement.isOpen();
    return async (ref, after, upTo) => {
      try {
        await (isReplaced ? this.replacement.table : this.#table).index(
          `"ref" = ? AND "refId" > ?${upTo === null ? "" : ` AND "refId" <= ?`}`,
          upTo === null ? [ref, after] : [ref, after, upTo],
        );
      } catch (error) {
        //? Another process gave the new index its place meanwhile, or an earlier release put its own there: both whole,
        //? and with triggers that keep them so.
        if (isReplaced ? await this.replacement.isOpen() : await this.#table.holdsScope()) throw error;
      }
    };
  }

  async holdsScope() {
    return (await this.#table.holdsScope(this.#indexesScope)) && !(await this.replacement.isOpen());
  }

  columns(
    constant: ConstantModel,
    database: DatabaseModel,
    alias: "NEW" | "OLD",
    scopePaths: readonly string[] = [],
    isForTable = false,
  ): SearchColumns | null {
    const columns = SearchMirror.columns(constant, database, (segments, path, role) =>
      this.#roleExpression(segments, path, role, { alias, isForTable }),
    );
    return columns && { ...columns, scope: this.#scopeExpression(database.refName, scopePaths, alias) };
  }

  modelTriggers(ref: string, next: SearchColumns, prev: SearchColumns | null): ModelTriggers {
    const table = quoteIdent(ref);
    const doc = quoteIdent(DOC_TABLE);
    const upsert = `INSERT INTO ${doc}("ref", "refId", ${SearchMirror.docColumns(next)})
      VALUES ('${ref}', NEW."id", ${SearchMirror.columnList(next)}) ${SearchMirror.upsertTail(next)}`;
    const purge = `DELETE FROM ${doc} WHERE "ref" = '${ref}' AND "refId" = %ID%`;
    // Every write rewrites `_doc`, so only a changed indexed value re-indexes — or a revived row (`OLD."removedAt"`).
    const changed = prev ? SearchMirror.changed(next, prev) : "1 = 1";
    const triggers: ModelTriggers = [
      [`${ref}_search_ai`, `AFTER INSERT ON ${table} WHEN NEW."removedAt" IS NULL BEGIN ${upsert}; END`],
      [
        `${ref}_search_au`,
        `AFTER UPDATE ON ${table} WHEN NEW."removedAt" IS NULL AND (OLD."removedAt" IS NOT NULL OR (${changed}))
         BEGIN ${upsert}; END`,
      ],
      [
        `${ref}_search_soft`,
        `AFTER UPDATE ON ${table} WHEN NEW."removedAt" IS NOT NULL AND OLD."removedAt" IS NULL
         BEGIN ${purge.replace("%ID%", 'NEW."id"')}; END`,
      ],
      [`${ref}_search_ad`, `AFTER DELETE ON ${table} BEGIN ${purge.replace("%ID%", 'OLD."id"')}; END`],
    ];
    return triggers;
  }

  async holdsModelTriggers(ref: string, triggers: ModelTriggers) {
    const rows = await this.#owner
      .getConnection()
      .prepare(`SELECT "sql" FROM "sqlite_master" WHERE "type" = 'trigger' AND "tbl_name" = ?`)
      .all<{ sql: string }>(ref);
    const held = new Set(rows.map(({ sql }) => sql));
    //? SQLite keeps the text as it was sent, without `IF NOT EXISTS`.
    return triggers.every(([name, sql]) => held.has(`CREATE TRIGGER ${quoteIdent(name)} ${sql}`));
  }

  async createModelTriggers(ref: string, triggers: ModelTriggers) {
    if (await this.holdsModelTriggers(ref, triggers)) return;
    await this.#atOnce(async () => {
      await this.dropModelTriggers(ref);
      await this.#createTriggers(triggers);
    });
  }

  async dropModelTriggers(ref: string) {
    const names = ["ai", "au", "soft", "ad"].map((suffix) => `${ref}_search_${suffix}`);
    const held = await this.#owner
      .getConnection()
      .prepare(
        `SELECT "name" FROM "sqlite_master" WHERE "type" = 'trigger' AND "name" IN (${names.map(() => "?").join(", ")})`,
      )
      .all<{ name: string }>(...names);
    if (!held.length) return;
    await this.#atOnce(async () => {
      for (const { name } of held)
        await this.#owner.getConnection().execute(`DROP TRIGGER IF EXISTS ${quoteIdent(name)}`);
    });
  }

  //? A write of another process is refused with "vtable constructor failed" where the schema changes again while its
  //? connection reads the last change, which several changes one by one bring about.
  async #atOnce(change: () => Promise<void>) {
    await (this.#owner.lockSchema?.(change) ?? change());
  }

  async merge() {
    await this.#owner
      .getConnection()
      .execute(`INSERT INTO ${quoteIdent(FTS_TABLE)}(${quoteIdent(FTS_TABLE)}, rank) VALUES('merge', ?)`, [
        MERGE_PAGES,
      ]);
  }

  join({ ref, text, prefix, columns, weights, scopes = [], isWhole, isAll }: SearchQuery): SearchFound | null {
    const words = Fts5SearchEngine.matchExpression(text, {
      prefix,
      columns: columns?.length ? columns : searchColumns,
    });
    if (!words) return null;
    const lists = scopes
      .filter(({ length }) => length <= (this.#indexesScope ? MAX_SCOPE_TOKENS : MAX_SCOPE_TESTS))
      .map((values) => values.map((value) => Fts5SearchEngine.#scopeToken(ref, value)));
    const scoped = lists.map(
      (tokens) => `${SCOPE_COLUMN} : (${tokens.map((token) => `"${token.replaceAll('"', '""')}"`).join(" OR ")})`,
    );
    const tested = this.#indexesScope ? [] : lists;
    const tests = tested.map(
      (tokens) => ` AND (${tokens.map(() => `instr(' ' || d."${SCOPE_COLUMN}" || ' ', ?) > 0`).join(" OR ")})`,
    );
    const match = this.#indexesScope ? [...scoped, words].join(" AND ") : words;
    const matching = `FROM ${FTS_TABLE} WHERE ${FTS_TABLE} MATCH ?`;
    //? With a `+` before both columns SQLite goes through the matches. By either one it may come from the rows of the
    //? model and ask the index again for each, and bm25 looks at every match each time.
    const ofModel = `FROM ${FTS_TABLE} JOIN ${DOC_TABLE} d ON d."fid" = ${FTS_TABLE}."rowid" WHERE ${FTS_TABLE} MATCH ? AND +d."ref" = ?`;
    const fid = `(SELECT "fid" FROM ${DOC_TABLE} WHERE "ref" = ? AND "refId" = ${quoteIdent(ref)}."id")`;
    const params = [match, ref, ...tested.flat().map((token) => ` ${token} `)];
    // bm25 takes no bind parameters, so the weights are interpolated; the compiler has proven them numeric.
    const score = `bm25(${FTS_TABLE}, ${weights.join(", ")}, 0)`;
    const found = (order: string) => `SELECT +d."refId" AS rid, ${order} AS score ${ofModel}${tests.join("")}`;
    return {
      sql: `(${found(score)})`,
      params,
      within: (indexed) => {
        const narrowed = indexed.map((rows) => Fts5SearchEngine.#amongFew(ref, rows));
        return {
          sql: `(${[found(score), ...narrowed.map(({ sql }) => sql)].join(" AND ")})`,
          params: [...params, ...narrowed.flatMap((test) => test.params)],
        };
      },
      hits: {
        count: { sql: `SELECT count(*) AS "hits" ${matching}`, params: [match] },
        holds: { sql: `${fid} IN (SELECT rowid ${matching})`, params: [ref, match] },
        ...(isWhole && {
          //? By `ref` and not by the model's token alone: another model's scope value may hold that word.
          live: { sql: ofModel, params: [match, ref] },
        }),
        ...(isAll &&
          lists.length === scopes.length && {
            newest: {
              beyond: { sql: `SELECT 1 ${matching} LIMIT 1 OFFSET ${MOST_SCORED}`, params: [match] },
              page: ({ sql, params: values }, limit, skip) =>
                Fts5SearchEngine.#newestPage(
                  (score) => ({
                    sql: `${found(score)} AND EXISTS (SELECT 1 FROM ${quoteIdent(ref)} WHERE "id" = d."refId" AND (${sql}))`,
                    params: [...params, ...values],
                  }),
                  { score, limit, skip },
                ),
            },
          }),
      },
    };
  }

  /** Whether a match is of one of `rows`; true for any match where there are more than a few of them. */
  static #amongFew(ref: string, rows: IndexedRows): SqlFrag {
    const [counted, ids] = [rows("1"), rows('"id"')];
    const fids = `SELECT "fid" FROM ${DOC_TABLE} WHERE "ref" = ? AND "refId" IN (${ids.sql})`;
    return {
      sql: `((SELECT count(*) FROM (${counted.sql} LIMIT ${FEW_ROWS + 1})) > ${FEW_ROWS} OR +${FTS_TABLE}."rowid" IN (${fids}))`,
      params: [...counted.params, ref, ...ids.params],
    };
  }

  static #newestPage(
    found: (order: string) => SqlFrag,
    { score, limit, skip }: { score: string; limit: number; skip: number },
  ): SqlFrag {
    //? fts5 gives its matches from the newest row back without a sort.
    const back = `ORDER BY ${FTS_TABLE}."rowid" DESC`;
    const [scored, older] = [Math.min(limit, MOST_SCORED - skip), Math.min(limit, skip + limit - MOST_SCORED)];
    const parts: SqlFrag[] = [];
    if (scored > 0) {
      const { sql, params } = found(score);
      const newest = `${sql} ${back} LIMIT ${MOST_SCORED}`;
      parts.push({
        sql: `SELECT * FROM (${newest}) ORDER BY score, rid DESC LIMIT ${scored} OFFSET ?`,
        params: [...params, skip],
      });
    }
    if (older > 0) {
      const { sql, params } = found(`${PAST_SCORES} - ${FTS_TABLE}."rowid"`);
      parts.push({ sql: `${sql} ${back} LIMIT ${older} OFFSET ?`, params: [...params, Math.max(skip, MOST_SCORED)] });
    }
    return {
      sql: `(${parts.map(({ sql }) => `SELECT * FROM (${sql})`).join(" UNION ALL ")})`,
      params: parts.flatMap(({ params }) => params),
    };
  }

  // Letters and digits only between the two, so an id stays one token of the index.
  static #scopeToken(ref: string, value: string) {
    return `${ref}x${value}`;
  }

  #scopeExpression(ref: string, paths: readonly string[], alias: "NEW" | "OLD") {
    if (!paths.length) return `'${Fts5SearchEngine.#scopeToken(ref, "")}'`;
    const tokens = paths.map((path) => {
      const value = `json_extract(${alias}."_doc", '${SearchMirror.sqlString(jsonPath(path))}')`;
      return `CASE WHEN length(${value}) <= ${SearchScope.maxLength} THEN '${Fts5SearchEngine.#scopeToken(ref, "")}' || ${value} ELSE '' END`;
    });
    return `(${tokens.join(" || ' ' || ")})`;
  }

  #ftsColumns() {
    return FTS_COLUMNS.map((column) =>
      column === SCOPE_COLUMN && !this.#indexesScope ? `${quoteIdent(column)} UNINDEXED` : quoteIdent(column),
    );
  }

  /** Without it a release adding a role fails every boot on `rebuild`; a dropped role's column stays, empty. */
  async #addMissingDocColumns() {
    const conn = this.#owner.getConnection();
    const existing = new Set(
      (await conn.prepare(`PRAGMA table_info(${quoteIdent(DOC_TABLE)})`).all<{ name: string }>()).map(
        (column) => column.name,
      ),
    );
    const missing = DOC_COLUMNS.filter((column) => !existing.has(column));
    for (const column of missing) {
      await conn.execute(
        `ALTER TABLE ${quoteIdent(DOC_TABLE)} ADD COLUMN ${quoteIdent(column)} TEXT NOT NULL DEFAULT ''`,
      );
    }
    return missing;
  }

  /**
   * Replaced only when changed: a write while `search_doc_au` is missing leaves ghost hits `integrity-check` passes.
   * Replacing resyncs the index, unless the caller is about to rebuild it. Those a start of 4.0.1 put up over an index
   * it had not filled yet stay: on one that is whole both do the same.
   */
  async #ensureMirrorTriggers({ resync = true } = {}) {
    if (await this.#table.holdsTriggers()) {
      await this.#table.createTriggers();
      return;
    }
    await this.#table.dropTriggers();
    await this.#table.createTriggers();
    if (resync) await this.#table.rebuild();
    await this.#table.noteTriggers();
  }

  /** Whether all of the mirror is indexed about as fast as a request is answered. */
  async #isOneStep() {
    const rows = await this.#owner
      .getConnection()
      .prepare(
        `SELECT ${this.replacement.rowSize} AS "size" FROM ${quoteIdent(DOC_TABLE)} LIMIT ${BackfillPace.tooManyRows}`,
      )
      .all<{ size: number }>();
    return BackfillPace.isOneStep(rows.map(({ size }) => Number(size)));
  }

  async #hasFunction(name: string) {
    return !!(await this.#owner
      .getConnection()
      .prepare(`SELECT 1 FROM pragma_function_list WHERE "name" = ?`)
      .get(name));
  }

  async #createTriggers(triggers: ModelTriggers) {
    const conn = this.#owner.getConnection();
    for (const [name, sql] of triggers) {
      // Two stores' `ensure()` overlap on boot, and a bare create would abort on "trigger already exists".
      await conn.execute(`CREATE TRIGGER IF NOT EXISTS ${quoteIdent(name)} ${sql}`);
    }
  }

  #roleExpression(
    segments: MirrorSegment[],
    path: string,
    role: string,
    { alias, isForTable }: { alias: "NEW" | "OLD"; isForTable: boolean },
  ) {
    const doc = `${alias}.${quoteIdent("_doc")}`;
    const arrayAt = segments.findIndex((segment) => segment.arrDepth > 0);
    // `filter` stores slugified `key_value` pairs: unicode61 splits on punctuation, which would break the pair.
    const wrap = (value: string) => (role === "filter" ? SearchMirror.filterToken(path, value) : value);
    const rows = (column: string, from: string, where = "") =>
      `COALESCE((SELECT group_concat(${wrap(column)}, ' ') FROM ${from}${where}), '')`;
    if (arrayAt < 0)
      return `COALESCE(${wrap(`json_extract(${doc}, '${SearchMirror.sqlString(jsonPath(path))}')`)}, '')`;
    const arrayPath = segments
      .slice(0, arrayAt + 1)
      .map((segment) => segment.name)
      .join(".");
    const array = `'${SearchMirror.sqlString(jsonPath(arrayPath))}'`;
    if (arrayAt === segments.length - 1) return rows("value", `json_each(${doc}, ${array})`);
    const leaf = SearchMirror.sqlString(segments[segments.length - 1].name);
    const tree = `json_tree(${doc}, ${array})`;
    // json_tree walks the subtree, so the leaf key selects `works[*].name`; an array leaf (`works[*].tags`) has no atom
    // of its own and is reached by parent link, or it would index as empty.
    const byParent = `t."parent" IN (SELECT p."id" FROM ${tree} AS p WHERE p."key" = '${leaf}')`;
    //? SQLite asks for the parents once in a trigger, but once for every node of the list where the document is a row
    //? of a table: 300 entries take 22 ms. There the parent is told by the path, which quotes a key unless it is plain.
    const byPath = [`.${leaf}`, `."${leaf}"`].map((end) => `substr(t."path", ${-end.length}) = '${end}'`).join(" OR ");
    return rows(
      `t."atom"`,
      `${tree} AS t`,
      ` WHERE t."atom" IS NOT NULL AND (t."key" = '${leaf}'
         OR ${isForTable ? byPath : byParent})`,
    );
  }
}
