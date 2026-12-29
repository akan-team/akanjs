import { Logger } from "akanjs/common";
import { type ConstantModel, textFieldRoles } from "akanjs/constant";
import { type DatabaseModel, type SearchColumn, searchColumns } from "akanjs/document";
import { DocumentStoreError } from "../../../documentStoreError";
import { PostgresDialect } from "../dialect/postgres";
import { PLANNED_PER_RUN } from "../driver/postgres";
import type { SqlFrag } from "../types";
import { likePattern, quoteIdent } from "../values";
import { type MirrorSegment, SearchMirror } from "./mirror";
import {
  DOC_TABLE,
  type ModelTriggers,
  type SearchColumns,
  type SearchEngine,
  type SearchIndexOwner,
  type SearchQuery,
} from "./types";

type PostgresSearchMode = { kind: "word"; unaccent: boolean } | { kind: "trigram"; caseSensitive: boolean };

export interface PostgresSearchOwner extends SearchIndexOwner {
  lockSchema<T>(fn: () => Promise<T>): Promise<T>;
  /** Whether `table` has these very triggers, and not others of their names. */
  holdsTriggers(table: string, triggers: ModelTriggers): Promise<boolean>;
}

/**
 * A weighted `tsvector` under GIN, or pg_trgm GIN for `trigram`. Matches the rows fts5 matches for the same text; only
 * the ranking differs, as `ts_rank` has no document-frequency term.
 */
export class PostgresSearchEngine implements SearchEngine {
  readonly merges = false;
  // Without it, a write committing between the backfill's snapshot and upsert is overwritten by the older value.
  readonly backfillLock = "FOR SHARE OF NEW";
  readonly unindexed = "";
  readonly rowSize = `pg_column_size("_doc")`;
  readonly sizesAtOnce = 5000;
  //? A write that waits for a row the backfill holds is next in line for it, and needs no gap to be seen in.
  readonly backfillRestMs = 10;
  static readonly #config = "akan_search";
  static readonly #purge = "akan_search_purge";
  static readonly #vectorIndex = `${DOC_TABLE}_tsv`;
  static readonly #trigramIndex = `${DOC_TABLE}_trgm`;
  // The default parser keeps `a@b.com`, `3.14` and `/usr/local` as one lexeme where unicode61 splits; spaced out first.
  static readonly #punctuation = `!"#$%&'()*+,-./:;<=>?@[\\]^_\`{|}~`;
  static readonly #asciiSeparators = /[^A-Za-z0-9\u0080-\u{10FFFF}]/gu;
  // A tsvector over 1MB fails the model write; unique two-syllable Hangul (the densest input) reaches it near 314,000
  // characters, so the columns stay under that together and prose `desc` keeps most of the room.
  static readonly #indexedChars: { [column in SearchColumn]: number } = {
    title: 20_000,
    tag: 20_000,
    filter: 20_000,
    desc: 200_000,
  };
  // Four columns, four tsvector weights. `ts_rank` takes them as {D, C, B, A}.
  static readonly #weightOf: { [column in SearchColumn]: "A" | "B" | "C" | "D" } = {
    title: "A",
    tag: "B",
    desc: "C",
    filter: "D",
  };
  static readonly #parserTokenTypes = [
    "asciiword",
    "word",
    "numword",
    "asciihword",
    "hword",
    "numhword",
    "hword_asciipart",
    "hword_part",
    "hword_numpart",
    "email",
    "url",
    "host",
    "url_path",
    "file",
    "sfloat",
    "float",
    "int",
    "uint",
    "version",
  ];
  static readonly #dialect = new PostgresDialect();

  readonly #owner: PostgresSearchOwner;
  readonly #tokenizer: string;
  readonly #schema: string;
  readonly #logger = new Logger("SearchIndex");
  #parsedMode: PostgresSearchMode | null = null;

  constructor(owner: PostgresSearchOwner, { tokenizer, schema }: { tokenizer: string; schema: string }) {
    this.#owner = owner;
    this.#tokenizer = tokenizer;
    this.#schema = schema;
  }

  /** Maps the fts5 tokenizer spelling onto what Postgres can build; anything else would silently match differently. */
  static mode(tokenizer: string): PostgresSearchMode {
    const [name = "", ...rest] = tokenizer
      .trim()
      .split(/\s+/)
      .map((word) => word.replace(/^(['"])(.*)\1$/, "$2"));
    const options = new Map<string, string>();
    for (let idx = 0; idx < rest.length; idx += 2) options.set(rest[idx], rest[idx + 1] ?? "");
    const only = (key: string, values: string[], fallback: string) => {
      if ([...options.keys()].some((option) => option !== key)) return null;
      const value = options.get(key) ?? fallback;
      return values.includes(value) ? value : null;
    };
    const diacritics = name === "unicode61" ? only("remove_diacritics", ["0", "1", "2"], "1") : null;
    if (diacritics) return { kind: "word", unaccent: diacritics !== "0" };
    const caseSensitive = name === "trigram" ? only("case_sensitive", ["0", "1"], "0") : null;
    if (caseSensitive) return { kind: "trigram", caseSensitive: caseSensitive === "1" };
    throw new DocumentStoreError(
      "searchMisconfigured",
      `Postgres text search reads AKAN_SEARCH_TOKENIZER as "unicode61 [remove_diacritics 0|1|2]" or "trigram [case_sensitive 0|1]", and "${tokenizer}" is neither. Fix AKAN_SEARCH_TOKENIZER, or set AKAN_SEARCH_ENABLED=0 to run without text search.`,
    );
  }

  /**
   * `<->` inside a term and `&` between terms, as fts5 reads a quoted term. Stripping ASCII punctuation removes every
   * tsquery syntax character, so a piece needs no escaping.
   */
  static tsquery(text: string, { prefix = false, columns }: { prefix?: boolean; columns?: readonly SearchColumn[] }) {
    const weights = columns?.map((column) => PostgresSearchEngine.#weightOf[column]).join("") ?? "";
    const terms = text
      .split(/\s+/)
      .map((term) => ({
        pieces: term.replace(PostgresSearchEngine.#asciiSeparators, " ").split(" ").filter(Boolean),
        takesEnding: SearchMirror.takesEnding(term),
      }))
      .filter(({ pieces }) => pieces.length);
    if (!terms.length) return null;
    return terms
      .map(({ pieces, takesEnding }, termIdx) =>
        pieces
          .map((piece, pieceIdx) => {
            const isOpen = prefix && pieceIdx === pieces.length - 1 && (termIdx === terms.length - 1 || takesEnding);
            const flags = `${isOpen ? "*" : ""}${weights}`;
            return `'${piece}'${flags ? `:${flags}` : ""}`;
          })
          .join(" <-> "),
      )
      .join(" & ");
  }

  get #mode() {
    this.#parsedMode ??= PostgresSearchEngine.mode(this.#tokenizer);
    return this.#parsedMode;
  }

  get #schemaIdent() {
    return quoteIdent(this.#schema);
  }

  get #doc() {
    return `${this.#schemaIdent}.${quoteIdent(DOC_TABLE)}`;
  }

  get #configName() {
    return `${this.#schemaIdent}.${quoteIdent(PostgresSearchEngine.#config)}`;
  }

  #qualified(name: string) {
    return `${this.#schemaIdent}.${quoteIdent(PostgresSearchEngine.#dialect.indexName(name))}`;
  }

  schemaDescriptor() {
    return {
      engine: "postgres",
      mode: this.#mode,
      doc: textFieldRoles,
      columns: searchColumns,
      vector: this.#vector(),
      purge: this.#purgeFunction(),
    };
  }

  async ensureSchema(current: boolean) {
    return { gained: await this.#ensureDoc(current) };
  }

  async #ensureDoc(current: boolean) {
    const mode = this.#mode;
    const conn = this.#owner.getConnection();
    const extension = this.#extensionName && (await this.#schemaOf(this.#extensionName));
    //? An index built without it would be taken for the right one at every later start.
    if (this.#extensionName && !extension)
      throw new DocumentStoreError(
        "searchMisconfigured",
        `The Postgres extension ${this.#extensionName}, which text search needs, was dropped while this server started. Start it again.`,
      );
    await this.#warnOnAsciiOnlyCase();
    await conn.execute(
      `CREATE TABLE IF NOT EXISTS ${this.#doc} ("ref" TEXT NOT NULL, "refId" TEXT NOT NULL, ${textFieldRoles
        .map((role) => `${quoteIdent(role)} TEXT NOT NULL DEFAULT ''`)
        .join(", ")}, PRIMARY KEY ("ref", "refId"))`,
    );
    if (current && (await this.#indexExists(mode))) return [];
    const added = await this.#addMissingDocColumns();
    // Dropped whole and rebuilt from `search_doc`, as fts5's `rebuild` does: the model tables are not re-read.
    await conn.execute(`DROP INDEX IF EXISTS ${this.#qualified(PostgresSearchEngine.#vectorIndex)}`);
    await conn.execute(`DROP INDEX IF EXISTS ${this.#qualified(PostgresSearchEngine.#trigramIndex)}`);
    await conn.execute(`ALTER TABLE ${this.#doc} DROP COLUMN IF EXISTS "tsv"`);
    await conn.execute(`DROP TEXT SEARCH CONFIGURATION IF EXISTS ${this.#configName}`);
    if (mode.kind === "word") {
      await conn.execute(`CREATE TEXT SEARCH CONFIGURATION ${this.#configName} (COPY = pg_catalog.simple)`);
      if (extension)
        await conn.execute(
          `ALTER TEXT SEARCH CONFIGURATION ${this.#configName} ALTER MAPPING FOR ${PostgresSearchEngine.#parserTokenTypes.join(", ")} WITH ${quoteIdent(extension)}."unaccent", pg_catalog.simple`,
        );
      await conn.execute(
        `ALTER TABLE ${this.#doc} ADD COLUMN "tsv" tsvector GENERATED ALWAYS AS (${this.#vector()}) STORED`,
      );
      await conn.execute(
        `CREATE INDEX ${quoteIdent(PostgresSearchEngine.#dialect.indexName(PostgresSearchEngine.#vectorIndex))} ON ${this.#doc} USING GIN ("tsv")`,
      );
    } else {
      const opclass = `${quoteIdent(extension ?? "public")}.gin_trgm_ops`;
      await conn.execute(
        `CREATE INDEX ${quoteIdent(PostgresSearchEngine.#dialect.indexName(PostgresSearchEngine.#trigramIndex))} ON ${this.#doc} USING GIN (${searchColumns
          .map((column) => `${quoteIdent(column)} ${opclass}`)
          .join(", ")})`,
      );
    }
    await conn.execute(this.#purgeFunction());
    await this.analyze();
    return added;
  }

  //? With no statistics of `tsv`, Postgres expects a word in a few rows and reads every match before the tenant's own.
  async analyze() {
    await this.#owner.getConnection().execute(`ANALYZE ${this.#doc}`);
  }

  columns(constant: ConstantModel, database: DatabaseModel, alias: "NEW" | "OLD") {
    return SearchMirror.columns(constant, database, (segments, path, role) =>
      this.#roleExpression(segments, path, role, alias),
    );
  }

  modelTriggers(ref: string, next: SearchColumns, prev: SearchColumns | null): ModelTriggers {
    const table = `${this.#schemaIdent}.${quoteIdent(ref)}`;
    const upsert = this.#qualified(`akan_search_${ref}`);
    const purge = `${this.#schemaIdent}.${quoteIdent(PostgresSearchEngine.#purge)}('${ref}')`;
    const values = (columns: SearchColumns) => `ARRAY[${SearchMirror.columnList(columns)}]`;
    // A WHEN cannot hold the subquery an array role needs, so the function compares; WHEN skips `updatedAt` bumps.
    const unchanged = prev
      ? `IF TG_OP = 'UPDATE' AND OLD."removedAt" IS NULL THEN
    IF next_values IS NOT DISTINCT FROM ${values(prev)} THEN
      RETURN NULL;
    END IF;
  END IF;
  `
      : "";
    const trigger = (suffix: string, event: string, when: string | null, call: string): [string, string] => {
      const name = PostgresSearchEngine.#dialect.indexName(`${ref}_search_${suffix}`);
      return [
        name,
        `CREATE OR REPLACE TRIGGER ${quoteIdent(name)} ${event} ON ${table} FOR EACH ROW ${when ? `WHEN (${when}) ` : ""}EXECUTE FUNCTION ${call}`,
      ];
    };
    return [
      [
        upsert,
        `CREATE OR REPLACE FUNCTION ${upsert}() RETURNS trigger LANGUAGE plpgsql AS $akan$
DECLARE
  next_values text[] := ${values(next)};
BEGIN
  ${unchanged}INSERT INTO ${this.#doc} ("ref", "refId", ${SearchMirror.docColumns(next)})
    VALUES ('${ref}', NEW."id", ${textFieldRoles.map((_, idx) => `next_values[${idx + 1}]`).join(", ")})
    ${SearchMirror.upsertTail(next)};
  RETURN NULL;
END
$akan$`,
      ],
      trigger("ai", "AFTER INSERT", `NEW."removedAt" IS NULL`, `${upsert}()`),
      trigger(
        "au",
        "AFTER UPDATE",
        `NEW."removedAt" IS NULL AND (OLD."removedAt" IS NOT NULL OR OLD."_doc" IS DISTINCT FROM NEW."_doc")`,
        `${upsert}()`,
      ),
      trigger("soft", "AFTER UPDATE", `NEW."removedAt" IS NOT NULL AND OLD."removedAt" IS NULL`, purge),
      trigger("ad", "AFTER DELETE", null, purge),
    ];
  }

  //? Asked for each model at every start, so of the triggers, which Postgres prints in its own words, the names must do:
  //? every release that changes one leaves another hash or another body.
  async holdsModelTriggers(ref: string, triggers: ModelTriggers) {
    const [[upsert, definition], ...rest] = triggers;
    const conn = this.#owner.getConnection();
    const held = await conn
      .prepare(
        `SELECT (SELECT count(*) FROM pg_trigger WHERE tgrelid = to_regclass(?) AND tgname = ANY(?::text[])) AS "count", to_regprocedure(?) IS NOT NULL AS "upsert", has_column_privilege('pg_catalog.pg_proc', 'prosrc', 'SELECT') AS "isReadable"`,
      )
      .get<{ count: number; upsert: boolean; isReadable: boolean }>(
        `${this.#schemaIdent}.${quoteIdent(ref)}`,
        rest.map(([name]) => name),
        `${upsert}()`,
      );
    if (!held?.upsert || held.count !== rest.length) return false;
    //? An operator may keep `prosrc` from the app's role, and Postgres refuses any statement that names it then.
    if (!held.isReadable) return true;
    const row = await conn
      .prepare(`SELECT prosrc AS "body" FROM pg_catalog.pg_proc WHERE oid = to_regprocedure(?)`)
      .get<{ body: string }>(`${upsert}()`);
    return row?.body === definition.split("$akan$")[1];
  }

  //? A new body of the function waits for nobody. A trigger waits for every write in flight on its table and holds up
  //? those after it, and a write may wait long for a row that the backfill of an earlier release holds.
  async createModelTriggers(ref: string, triggers: ModelTriggers) {
    const [[, definition], ...rest] = triggers;
    await this.#owner.lockSchema(async () => {
      const conn = this.#owner.getConnection();
      await conn.execute(definition);
      if (await this.#owner.holdsTriggers(`${this.#schemaIdent}.${quoteIdent(ref)}`, rest)) return;
      for (const [, sql] of rest) await conn.execute(sql);
    });
  }

  // Every boot drops triggers for each model without a text role; reading the catalog first spares a schema-lock turn.
  async dropModelTriggers(ref: string) {
    const table = `${this.#schemaIdent}.${quoteIdent(ref)}`;
    const upsert = this.#qualified(`akan_search_${ref}`);
    const names = ["ai", "au", "soft", "ad"].map((suffix) =>
      PostgresSearchEngine.#dialect.indexName(`${ref}_search_${suffix}`),
    );
    const existing = async () => {
      const row = await this.#owner
        .getConnection()
        .prepare(
          `SELECT ARRAY(SELECT tgname::text FROM pg_trigger WHERE tgrelid = to_regclass(?) AND tgname = ANY(?::text[])) AS "triggers", to_regprocedure(?) IS NOT NULL AS "upsert"`,
        )
        .get<{ triggers: string[]; upsert: boolean }>(table, names, `${upsert}()`);
      return { triggers: row?.triggers ?? [], upsert: !!row?.upsert };
    };
    const found = await existing();
    if (!found.triggers.length && !found.upsert) return;
    await this.#owner.lockSchema(async () => {
      const conn = this.#owner.getConnection();
      const { triggers, upsert: hasUpsert } = await existing();
      for (const name of triggers) await conn.execute(`DROP TRIGGER IF EXISTS ${quoteIdent(name)} ON ${table}`);
      if (hasUpsert) await conn.execute(`DROP FUNCTION IF EXISTS ${upsert}()`);
    });
  }

  async holdsScope() {
    return true;
  }

  // GIN keeps a pending list that autovacuum folds in; there is nothing to merge on a timer.
  async merge() {}

  join({ ref, text, prefix, columns, weights }: SearchQuery): SqlFrag | null {
    const mode = this.#mode;
    return mode.kind === "word"
      ? this.#wordJoin(ref, text, prefix, columns, weights)
      : this.#trigramJoin(ref, text, columns, weights, mode.caseSensitive);
  }

  #wordJoin(
    ref: string,
    text: string,
    prefix: boolean,
    columns: readonly SearchColumn[] | undefined,
    weights: readonly number[],
  ): SqlFrag | null {
    const query = PostgresSearchEngine.tsquery(text, { prefix, columns });
    if (!query) return null;
    // `ts_rank` refuses a weight above 1, and scaling every weight by one factor leaves its order alone.
    const top = Math.max(...weights);
    const byWeight = Object.fromEntries(
      searchColumns.map((column, idx) => [PostgresSearchEngine.#weightOf[column], top > 0 ? weights[idx] / top : 0]),
    );
    const rankWeights = `{${["D", "C", "B", "A"].map((weight) => byWeight[weight]).join(",")}}`;
    return {
      sql:
        `(SELECT ${PLANNED_PER_RUN} d."refId" AS rid, -ts_rank('${rankWeights}'::float4[], d."tsv", q."query") AS score ` +
        `FROM ${quoteIdent(DOC_TABLE)} d, to_tsquery(?::regconfig, ?) AS q("query") ` +
        `WHERE d."ref" = ? AND d."tsv" @@ q."query")`,
      params: [this.#configName, query, ref],
    };
  }

  // fts5's trigram tokenizer matches a term as a substring, and a term under three characters matches nothing: it is
  // dropped from a query that has a longer one, and the query matches no row without one.
  #trigramJoin(
    ref: string,
    text: string,
    columns: readonly SearchColumn[] | undefined,
    weights: readonly number[],
    caseSensitive: boolean,
  ): SqlFrag | null {
    const terms = text.split(/\s+/).filter((term) => [...term].length >= 3);
    if (!terms.length) return null;
    const scoped = columns?.length ? columns : searchColumns;
    const operator = caseSensitive ? "LIKE" : "ILIKE";
    const hit = (column: SearchColumn) => `d.${quoteIdent(column)} ${operator} ? ESCAPE '\\'`;
    const score = scoped
      .flatMap((column) => terms.map(() => `${weights[searchColumns.indexOf(column)]} * (${hit(column)})::int`))
      .join(" + ");
    const where = terms.map(() => `(${scoped.map(hit).join(" OR ")})`).join(" AND ");
    return {
      sql: `(SELECT ${PLANNED_PER_RUN} d."refId" AS rid, -(${score}) AS score FROM ${quoteIdent(DOC_TABLE)} d WHERE d."ref" = ? AND ${where})`,
      params: [
        ...scoped.flatMap(() => terms.map(likePattern)),
        ref,
        ...terms.flatMap((term) => scoped.map(() => likePattern(term))),
      ],
    };
  }

  #vector() {
    const config = `'${SearchMirror.sqlString(this.#configName)}'::regconfig`;
    const spaces = " ".repeat(PostgresSearchEngine.#punctuation.length);
    const part = (column: SearchColumn) =>
      `setweight(to_tsvector(${config}, translate(left(${quoteIdent(column)}, ${PostgresSearchEngine.#indexedChars[column]}), '${SearchMirror.sqlString(PostgresSearchEngine.#punctuation)}', '${spaces}')), '${PostgresSearchEngine.#weightOf[column]}')`;
    // `||` starts the right vector one position after the left one ends, so a phrase would match across two columns.
    // A lexeme no query can hold — every ASCII punctuation mark is spaced out of a query — keeps a position between.
    return (["title", "tag", "filter", "desc"] as const).map(part).join(` || '''|'':1'::tsvector || `);
  }

  #purgeFunction() {
    return `CREATE OR REPLACE FUNCTION ${this.#schemaIdent}.${quoteIdent(PostgresSearchEngine.#purge)}() RETURNS trigger LANGUAGE plpgsql AS $akan$
BEGIN
  DELETE FROM ${this.#doc} WHERE "ref" = TG_ARGV[0] AND "refId" = OLD."id";
  RETURN NULL;
END
$akan$`;
  }

  //? An extension belongs to the whole database, while the schema's lock holds back only the servers of one app.
  async prepare() {
    const name = this.#extensionName;
    if (!name || (await this.#schemaOf(name))) return;
    try {
      await this.#owner.getConnection().execute(`CREATE EXTENSION IF NOT EXISTS ${name}`);
    } catch (error) {
      //? The database refuses it as well where another app made it in the same moment.
      if (await this.#schemaOf(name)) return;
      const message = error instanceof Error ? error.message : String(error);
      throw new DocumentStoreError(
        "searchMisconfigured",
        `Text search with tokenizer "${this.#tokenizer}" needs the Postgres extension ${name}, which this role could not create: ${message}. Run CREATE EXTENSION ${name} as a role that may, or set AKAN_SEARCH_ENABLED=0 to run without text search.`,
        { cause: error },
      );
    }
  }

  get #extensionName() {
    const mode = this.#mode;
    if (mode.kind === "trigram") return "pg_trgm";
    return mode.unaccent ? "unaccent" : null;
  }

  async #schemaOf(extension: string) {
    const row = await this.#owner
      .getConnection()
      .prepare(
        `SELECT n.nspname AS "schema" FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = ?`,
      )
      .get<{ schema: string }>(extension);
    return row?.schema ?? null;
  }

  async #warnOnAsciiOnlyCase() {
    const row = await this.#owner
      .getConnection()
      .prepare(`SELECT lower('É') = 'é' AS "folds"`)
      .get<{ folds: boolean }>();
    if (row?.folds) return;
    this.#logger.warn(
      "This database's LC_CTYPE folds ASCII case only, so Postgres text search keeps Unicode case and non-ASCII punctuation inside words where SQLite does not. Create the database with a UTF-8 LC_CTYPE such as en_US.UTF-8 or C.UTF-8.",
    );
  }

  async #indexExists(mode: PostgresSearchMode) {
    const index = mode.kind === "word" ? PostgresSearchEngine.#vectorIndex : PostgresSearchEngine.#trigramIndex;
    const row = await this.#owner
      .getConnection()
      .prepare(`SELECT to_regclass(?) IS NOT NULL AS "exists"`)
      .get<{ exists: boolean }>(this.#qualified(index));
    return !!row?.exists;
  }

  async #addMissingDocColumns() {
    const conn = this.#owner.getConnection();
    const rows = await conn
      .prepare(`SELECT column_name AS "name" FROM information_schema.columns WHERE table_schema = ? AND table_name = ?`)
      .all<{ name: string }>(this.#schema, DOC_TABLE);
    const existing = new Set(rows.map((row) => row.name));
    const missing = textFieldRoles.filter((role) => !existing.has(role));
    for (const role of missing)
      await conn.execute(`ALTER TABLE ${this.#doc} ADD COLUMN ${quoteIdent(role)} TEXT NOT NULL DEFAULT ''`);
    return missing;
  }

  #roleExpression(segments: MirrorSegment[], path: string, role: string, alias: "NEW" | "OLD") {
    const doc = `${alias}.${quoteIdent("_doc")}`;
    const wrap = (value: string) => (role === "filter" ? SearchMirror.filterToken(path, value) : value);
    if (segments.every((segment) => !segment.arrDepth)) {
      const textPath = `{${segments.map((segment) => segment.name).join(",")}}`;
      return `COALESCE(${wrap(`(${doc} #>> '${SearchMirror.sqlString(textPath)}')`)}, '')`;
    }
    // The declared path exactly, where SQLite's json_tree also matches the leaf key deeper down.
    const jsonPath = `$${segments
      .map(({ name, arrDepth }) => `."${name.replace(/["\\]/g, (char) => `\\${char}`)}"${"[*]".repeat(arrDepth)}`)
      .join("")}`;
    return `COALESCE((SELECT string_agg(${wrap(`(v #>> '{}')`)}, ' ') FROM jsonb_path_query(${doc}, '${SearchMirror.sqlString(jsonPath)}') AS v), '')`;
  }
}
