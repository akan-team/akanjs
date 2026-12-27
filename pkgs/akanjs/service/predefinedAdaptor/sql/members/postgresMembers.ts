import type { AkanSqlClient, SqlFrag } from "../types";
import { encodeSqlValue, jsonStr, quoteIdent } from "../values";
import { MEMBER_ID, MEMBER_VALUE, type MemberEngine, type MemberKey, type MemberSpec } from "./types";

const ROW_COLUMNS = ["id", "createdAt", "updatedAt", "removedAt", "_doc"].map(quoteIdent);
const OPERATORS = { gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;
//? A B-tree refuses an entry over 2704 bytes, and a character takes up to four.
const ELEMENT_CHARS = 255;

export class PostgresMembers implements MemberEngine {
  readonly #schema: () => string;

  /** `schema` is asked when a table is made: the adaptor learns it once it is connected. */
  constructor(schema: () => string) {
    this.#schema = schema;
  }

  // The trigger's function names its tables by schema: a session with another `search_path` writes the rows as well.
  #at(name: string) {
    return `${quoteIdent(this.#schema())}.${quoteIdent(name)}`;
  }

  definition(name: string, spec: MemberSpec): string[] {
    const table = this.#at(spec.table);
    const side = this.#at(name);
    const columns = PostgresMembers.#columns(spec);
    const [before, after] = [PostgresMembers.#row("OLD"), PostgresMembers.#row("NEW")];
    const elements = (source: string) => PostgresMembers.#elements(spec, source);
    const covered = (source: string) => `(SELECT ROW("_r".*) FROM (${PostgresMembers.#covered(spec, source)}) AS "_r")`;
    const same = columns.map((column) => `"_side".${column} = "_gone".${column}`).join(" AND ");
    const typed = (column: string) => {
      const key = [...spec.lead, ...spec.tail].find((held) => held.column === column);
      return `${column} ${key ? PostgresMembers.#typeOf(key) : `TEXT${column === MEMBER_VALUE ? ` COLLATE "C"` : ""}`} NOT NULL`;
    };
    return [
      `CREATE TABLE ${side} (${columns.map(typed).join(", ")})`,
      `CREATE UNIQUE INDEX ${quoteIdent(`${name}_in`)} ON ${side} (${columns.join(", ")})`,
      `CREATE OR REPLACE FUNCTION ${this.#at(`${name}_fn`)}() RETURNS trigger LANGUAGE plpgsql AS $akan$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    TRUNCATE ${side};
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND ${covered(before)} IS NOT DISTINCT FROM ${covered(after)} THEN
    RETURN NULL;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    DELETE FROM ${side} AS "_side" USING (${elements(before)} EXCEPT ${elements(after)}) AS "_gone" WHERE ${same};
  END IF;
  IF TG_OP <> 'DELETE' THEN
    INSERT INTO ${side} (${columns.join(", ")}) ${elements(after)} EXCEPT ${elements(before)} ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END
$akan$`,
      `CREATE TRIGGER ${quoteIdent(`${name}_tt`)} AFTER TRUNCATE ON ${table} FOR EACH STATEMENT EXECUTE FUNCTION ${this.#at(`${name}_fn`)}()`,
      `CREATE TRIGGER ${quoteIdent(`${name}_tr`)} AFTER INSERT OR UPDATE OR DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION ${this.#at(`${name}_fn`)}()`,
    ];
  }

  async isWhole(client: AkanSqlClient, name: string, table: string) {
    const row = await client
      .prepare(
        `SELECT count(*) AS "parts" FROM (
          SELECT 1 FROM pg_index WHERE indexrelid = to_regclass(?) AND indisvalid
          UNION ALL SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass(?) AND tgenabled <> 'D' AND tgname = ANY(?::text[])
        ) AS "_parts"`,
      )
      .get<{ parts: number }>(this.#at(`${name}_in`), this.#at(table), [`${name}_tr`, `${name}_tt`]);
    return Number(row?.parts) === 3;
  }

  drop(name: string, table: string) {
    return [
      ...["tr", "tt"].map(
        (suffix) => `DROP TRIGGER IF EXISTS ${quoteIdent(`${name}_${suffix}`)} ON ${this.#at(table)}`,
      ),
      `DROP FUNCTION IF EXISTS ${this.#at(`${name}_fn`)}()`,
      `DROP TABLE IF EXISTS ${this.#at(name)}`,
    ];
  }

  //? Planned for one row, a key that is not set turns into the constant that stands for it, whose collation is not the
  //? key's, and Postgres refuses to compare the two rows. The name is a hash of the definition, so it stays out of there.
  async renew(client: AkanSqlClient, name: string): Promise<boolean> {
    const keeper = `${this.#at(`${name}_fn`)}()`;
    const isPlannedPerRow = await client
      .prepare(`SELECT 1 AS "is" FROM pg_proc WHERE oid = to_regprocedure(?) AND proconfig IS NULL`)
      .get(keeper);
    if (isPlannedPerRow) await client.execute(`ALTER FUNCTION ${keeper} SET plan_cache_mode = force_generic_plan`);
    return false;
  }

  // `FOR SHARE`: a write that commits between this statement's snapshot and its insert would leave its old elements.
  fill(name: string, spec: MemberSpec) {
    const rows = PostgresMembers.#elements(spec, quoteIdent(spec.table), `"id" > ? AND "id" <= ? FOR SHARE`);
    return `INSERT INTO ${quoteIdent(name)} (${PostgresMembers.#columns(spec).join(", ")}) ${rows} ON CONFLICT DO NOTHING`;
  }

  holds(value: unknown) {
    const element = encodeSqlValue(value);
    if (typeof element === "number")
      return Number.isFinite(element)
        ? { sql: `${MEMBER_VALUE} = trim_scale(?::text::numeric)::text`, params: [String(element)], isExact: true }
        : null;
    if (typeof element !== "string" && typeof element !== "boolean") return null;
    const text = jsonStr(element);
    return {
      sql: `${MEMBER_VALUE} = left(?::text::jsonb::text, ${ELEMENT_CHARS})`,
      params: [text],
      isExact: text.length < ELEMENT_CHARS,
    };
  }

  equals({ column, isColumn, kind }: MemberKey, value: unknown): SqlFrag | null {
    const operand = encodeSqlValue(value);
    if (operand === null) return isColumn ? null : { sql: `${column} = ${PostgresMembers.#unset(kind)}`, params: [] };
    return PostgresMembers.#compare({ column, isColumn, kind }, "=", operand);
  }

  within(key: MemberKey, op: keyof typeof OPERATORS, value: unknown): SqlFrag | null {
    const compared = PostgresMembers.#compare(key, OPERATORS[op], encodeSqlValue(value));
    if (!compared || key.isColumn) return compared;
    return { ...compared, sql: `${compared.sql} AND ${key.column} <> ${PostgresMembers.#unset(key.kind)}` };
  }

  static #compare({ column, isColumn, kind }: Omit<MemberKey, "path" | "expr">, operator: string, operand: unknown) {
    if (isColumn)
      return typeof operand === "number" && Number.isFinite(operand)
        ? { sql: `${column} ${operator} ?`, params: [operand] }
        : null;
    if (kind === "text")
      return typeof operand === "string" ? { sql: `${column} ${operator} ?`, params: [` ${operand}`] } : null;
    return ["string", "number", "boolean"].includes(typeof operand)
      ? { sql: `${column} ${operator} ?::text::jsonb`, params: [jsonStr(operand)] }
      : null;
  }

  // A unique index takes two equal rows that hold a NULL, so a key that is not set is one that sorts before all others.
  static #unset(kind: MemberKey["kind"]) {
    return kind === "text" ? `''` : `'null'::jsonb`;
  }

  static #typeOf({ path, isColumn, kind }: MemberKey) {
    if (isColumn) return path === "id" ? "TEXT" : "BIGINT";
    return kind === "text" ? `TEXT COLLATE "C"` : "JSONB";
  }

  static #stored({ expr, isColumn, kind }: MemberKey) {
    if (isColumn) return expr;
    return kind === "text" ? `COALESCE(' ' || ${expr}, '')` : `COALESCE(${expr}, 'null'::jsonb)`;
  }

  static #columns({ lead, tail }: MemberSpec) {
    return [...lead.map(({ column }) => column), MEMBER_VALUE, ...tail.map(({ column }) => column), MEMBER_ID];
  }

  static #row(alias: "NEW" | "OLD") {
    return `(SELECT ${ROW_COLUMNS.map((column) => `${alias}.${column} AS ${column}`).join(", ")}) AS "_row"`;
  }

  /** The keys and the list of each row of `source` the index covers. */
  static #covered({ list, lead, tail, predicate }: MemberSpec, source: string, range?: string) {
    const keys = [...lead, ...tail].map((key) => `${PostgresMembers.#stored(key)} AS ${key.column}`);
    const columns = [...keys, `"id" AS ${MEMBER_ID}`, `"_doc" -> '${list.replaceAll("'", "''")}' AS "_list"`];
    const conditions = [`"removedAt" IS NULL`, ...(predicate ? [`(${predicate})`] : []), ...(range ? [range] : [])];
    return `SELECT ${columns.join(", ")} FROM ${source} WHERE ${conditions.join(" AND ")}`;
  }

  // jsonb holds a scalar to contain itself, and 1.0 to be 1.
  static #elements(spec: MemberSpec, source: string, range?: string) {
    const element = `CASE jsonb_typeof("_e") WHEN 'number' THEN trim_scale(("_e" #>> '{}')::numeric)::text ELSE left("_e"::text, ${ELEMENT_CHARS}) END`;
    const columns = PostgresMembers.#columns(spec).map((column) =>
      column === MEMBER_VALUE ? `${element} COLLATE "C" AS ${MEMBER_VALUE}` : `"_r".${column} AS ${column}`,
    );
    return `SELECT ${columns.join(", ")} FROM (${PostgresMembers.#covered(spec, source, range)}) AS "_r", jsonb_array_elements(CASE jsonb_typeof("_r"."_list") WHEN 'array' THEN "_r"."_list" ELSE jsonb_build_array("_r"."_list") END) AS "_e" WHERE jsonb_typeof("_e") IN ('string', 'number', 'boolean')`;
  }
}
