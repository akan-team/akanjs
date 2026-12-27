import type { AkanSqlClient, SqlFrag } from "../types";
import { encodeSqlValue, jsonAt, jsonPathSql, quoteIdent } from "../values";
import { MEMBER_ID, MEMBER_VALUE, type MemberEngine, type MemberKey, type MemberSpec } from "./types";

const ROW_COLUMNS = ["id", "createdAt", "updatedAt", "removedAt", "_doc"].map(quoteIdent);
const OPERATORS = { gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;
//? A primary key without a rowid takes no NULL. JSON has no infinity, and like NULL it sorts before every value.
const UNSET = "-9e999";

/** How the list of a row is taken out of the document, and its elements out of that. */
interface ListReading {
  listOf: (list: string) => string;
  elements: string;
}

export class SqliteMembers implements MemberEngine {
  static readonly #reading: ListReading = {
    listOf: (list) => `"_doc" -> ${jsonPathSql(list)}`,
    elements: `CASE substr("_r"."_list", 1, 1) WHEN '[' THEN "_r"."_list" ELSE json_array(json("_r"."_list")) END`,
  };
  //? Up to 4.0.2, which left a text in the place of the list out, or took the list in it where the text is JSON itself.
  static readonly #firstReading: ListReading = {
    listOf: (list) => `json_extract(${jsonAt('"_doc"', list)})`,
    elements: `CASE WHEN json_valid("_r"."_list") THEN "_r"."_list" ELSE '[]' END`,
  };
  /** What that release took in where a row holds no list. */
  static readonly #firstOfSingles: ListReading = {
    ...SqliteMembers.#firstReading,
    listOf: (list) => `CASE WHEN ${SqliteMembers.#isSingle(list)} THEN ${SqliteMembers.#firstReading.listOf(list)} END`,
  };

  definition(name: string, spec: MemberSpec): string[] {
    return SqliteMembers.#made(name, spec, SqliteMembers.#reading, SqliteMembers.#firstOfSingles);
  }

  //? A table of 4.0.2 is kept under its name: only a command drops one that no declaration names any more.
  signature(spec: MemberSpec): string[] {
    return SqliteMembers.#made("", spec, SqliteMembers.#firstReading);
  }

  leftOut(spec: MemberSpec): MemberSpec {
    const isSingle = SqliteMembers.#isSingle(spec.list);
    return { ...spec, predicate: spec.predicate ? `(${spec.predicate}) AND ${isSingle}` : isSingle };
  }

  static #isSingle(list: string) {
    return `json_type(${jsonAt('"_doc"', list)}) NOT IN ('array', 'null')`;
  }

  /** `earlier`: a reading by which a table that is kept may have been filled, for a removal to take out as well. */
  static #made(name: string, spec: MemberSpec, reading: ListReading, earlier?: ListReading): string[] {
    const table = quoteIdent(spec.table);
    const side = quoteIdent(name);
    const columns = SqliteMembers.#columns(spec);
    const [before, after] = [SqliteMembers.#row("OLD"), SqliteMembers.#row("NEW")];
    const elements = (source: string) => SqliteMembers.#elements(spec, source, { reading });
    const removed = earlier
      ? `${elements(before)} UNION ALL ${SqliteMembers.#elements(spec, before, { reading: earlier })}`
      : elements(before);
    const keysOf = (source: string) => SqliteMembers.#covered(spec, source, { reading });
    const held = [...spec.lead, ...spec.tail].map(({ column }) => column);
    const added = (rows: string) => `INSERT INTO ${side} (${columns.join(", ")}) ${rows} ON CONFLICT DO NOTHING`;
    const dropped = (rows: string) =>
      `DELETE FROM ${side} WHERE ${[
        `${MEMBER_VALUE} IN (SELECT ${MEMBER_VALUE} FROM (${rows}))`,
        ...held.map((column) => `${column} = (SELECT ${column} FROM (${keysOf(before)}))`),
        `${MEMBER_ID} = OLD."id"`,
      ].join(" AND ")}`;
    return [
      `CREATE TABLE ${side} (${columns.map((column) => `${column} NOT NULL`).join(", ")}, PRIMARY KEY (${columns.join(", ")})) WITHOUT ROWID`,
      `CREATE TRIGGER ${quoteIdent(`${name}_ai`)} AFTER INSERT ON ${table} WHEN NEW."removedAt" IS NULL BEGIN ${added(elements(after))}; END`,
      `CREATE TRIGGER ${quoteIdent(`${name}_au`)} AFTER UPDATE ON ${table} WHEN (${keysOf(before)}) IS NOT (${keysOf(after)}) BEGIN ${dropped(`${removed} EXCEPT ${elements(after)}`)}; ${added(`${elements(after)} EXCEPT ${elements(before)}`)}; END`,
      `CREATE TRIGGER ${quoteIdent(`${name}_ad`)} AFTER DELETE ON ${table} WHEN OLD."removedAt" IS NULL BEGIN ${dropped(removed)}; END`,
    ];
  }

  async isWhole(client: AkanSqlClient, name: string, table: string) {
    const row = await client
      .prepare(
        `SELECT count(*) AS "parts" FROM "sqlite_master" WHERE ("type" = 'table' AND "name" = ?) OR ("type" = 'trigger' AND "tbl_name" = ? AND "name" IN (?, ?, ?))`,
      )
      .get<{ parts: number }>(name, table, ...SqliteMembers.#triggers(name));
    return Number(row?.parts) === 4;
  }

  async renew(client: AkanSqlClient, name: string, spec: MemberSpec): Promise<boolean> {
    const names = SqliteMembers.#triggers(name);
    const held = await client
      .prepare(`SELECT "sql" FROM "sqlite_master" WHERE "type" = 'trigger' AND "name" IN (?, ?, ?)`)
      .all<{ sql: string }>(...names);
    const [, ...triggers] = this.definition(name, spec);
    if (triggers.every((trigger) => held.some(({ sql }) => sql === trigger))) return false;
    for (const trigger of names) await client.execute(`DROP TRIGGER IF EXISTS ${quoteIdent(trigger)}`);
    for (const trigger of triggers) await client.execute(trigger);
    return true;
  }

  drop(name: string) {
    return [
      ...SqliteMembers.#triggers(name).map((trigger) => `DROP TRIGGER IF EXISTS ${quoteIdent(trigger)}`),
      `DROP TABLE IF EXISTS ${quoteIdent(name)}`,
    ];
  }

  fill(name: string, spec: MemberSpec) {
    const rows = SqliteMembers.#elements(spec, quoteIdent(spec.table), { range: `"id" > ? AND "id" <= ?` });
    return `INSERT INTO ${quoteIdent(name)} (${SqliteMembers.#columns(spec).join(", ")}) ${rows} ON CONFLICT DO NOTHING`;
  }

  takeOut(name: string, spec: MemberSpec) {
    const columns = SqliteMembers.#columns(spec).join(", ");
    const range = `"id" > ? AND "id" <= ?`;
    const rows = SqliteMembers.#elements(spec, quoteIdent(spec.table), { reading: SqliteMembers.#firstReading, range });
    return `DELETE FROM ${quoteIdent(name)} WHERE (${columns}) IN (${rows})`;
  }

  holds(value: unknown) {
    const element = encodeSqlValue(value);
    if (!["string", "number", "boolean", "bigint"].includes(typeof element)) return null;
    return { sql: `${MEMBER_VALUE} = ?`, params: [element], isExact: true };
  }

  equals({ column, isColumn }: MemberKey, value: unknown): SqlFrag | null {
    const operand = encodeSqlValue(value);
    if (operand === null) return isColumn ? null : { sql: `${column} = ${UNSET}`, params: [] };
    return SqliteMembers.#compares(isColumn, operand) ? { sql: `${column} = ?`, params: [operand] } : null;
  }

  within({ column, isColumn }: MemberKey, op: keyof typeof OPERATORS, value: unknown): SqlFrag | null {
    const operand = encodeSqlValue(value);
    if (!SqliteMembers.#compares(isColumn, operand)) return null;
    const isSet = isColumn || op === "gt" || op === "gte" ? "" : ` AND ${column} > ${UNSET}`;
    return { sql: `${column} ${OPERATORS[op]} ?${isSet}`, params: [operand] };
  }

  //? A column of the model table turns '5' into 5 before it compares, which the side table's untyped one does not.
  static #compares(isColumn: boolean, operand: unknown) {
    if (typeof operand === "number") return Number.isFinite(operand);
    return !isColumn && (typeof operand === "string" || typeof operand === "boolean");
  }

  static #triggers(name: string) {
    return [`${name}_ai`, `${name}_au`, `${name}_ad`];
  }

  static #columns({ lead, tail }: MemberSpec) {
    return [...lead.map(({ column }) => column), MEMBER_VALUE, ...tail.map(({ column }) => column), MEMBER_ID];
  }

  static #row(alias: "NEW" | "OLD") {
    return `(SELECT ${ROW_COLUMNS.map((column) => `${alias}.${column} AS ${column}`).join(", ")})`;
  }

  /** The keys and the list of each row of `source` the index covers. */
  static #covered(
    { list, lead, tail, predicate }: MemberSpec,
    source: string,
    { reading = SqliteMembers.#reading, range }: { reading?: ListReading; range?: string } = {},
  ) {
    const keys = [...lead, ...tail].map(({ expr, column, isColumn }) =>
      isColumn ? `${expr} AS ${column}` : `COALESCE(${expr}, ${UNSET}) AS ${column}`,
    );
    const columns = [...keys, `"id" AS ${MEMBER_ID}`, `${reading.listOf(list)} AS "_list"`];
    //? With the `+` a range of ids is read by id: SQLite would rather go through every live row by an index.
    const conditions = [
      ...(range ? [range, `+"removedAt" IS NULL`] : [`"removedAt" IS NULL`]),
      ...(predicate ? [`(${predicate})`] : []),
    ];
    return `SELECT ${columns.join(", ")} FROM ${source} WHERE ${conditions.join(" AND ")}`;
  }

  static #elements(
    spec: MemberSpec,
    source: string,
    { reading = SqliteMembers.#reading, range }: { reading?: ListReading; range?: string } = {},
  ) {
    const columns = SqliteMembers.#columns(spec).map((column) =>
      column === MEMBER_VALUE ? `"_e"."value" AS ${MEMBER_VALUE}` : `"_r".${column} AS ${column}`,
    );
    return `SELECT ${columns.join(", ")} FROM (${SqliteMembers.#covered(spec, source, { reading, range })}) AS "_r", json_each(${reading.elements}) AS "_e" WHERE "_e"."value" IS NOT NULL`;
  }
}
