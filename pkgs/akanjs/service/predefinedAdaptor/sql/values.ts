import { dayjs } from "akanjs/base";
import { Err } from "akanjs/dictionary";
import { baseDocumentColumns, encodeDocumentValue, sanitizeJson } from "akanjs/document";
import { ModelPath, type ModelPathRef } from "../../../document/modelPath";
import { DocumentStoreError } from "../../documentStoreError";
import type { QueryLeafOps, SqlFrag } from "./types";

export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value) && !(value instanceof Buffer);
export const isJsonRecord = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};
// A string, a quoted name, a comment or a `$tag$` body: a `?` or a `$name` inside one is text.
const quotedSpans = [
  String.raw`\b[eE]'(?:[^'\\]|\\[^]|'')*'`,
  "'[^']*'",
  '"[^"]*"',
  "--[^\n]*",
  String.raw`/\*[^]*?\*/`,
  String.raw`(\$(?:[A-Za-z_]\w*)?\$)[^]*?\1`,
].join("|");
const placeholders = new RegExp(`${quotedSpans}|\\?`, "g");
const namedPlaceholders = new RegExp(String.raw`${quotedSpans}|\$[A-Za-z_]\w*`, "g");
const isNamed = /^\$\w+$/;

export const toPostgresSql = (sql: string, params: unknown[]) => {
  if (params.length === 1 && isPlainObject(params[0])) {
    const named = params[0];
    const values: unknown[] = [];
    const text = sql.replace(namedPlaceholders, (token) => {
      if (!isNamed.test(token)) return token;
      values.push(named[token.slice(1)]);
      return `$${values.length}`;
    });
    return { sql: text, params: values };
  }
  let index = 0;
  return {
    sql: sql.replace(placeholders, (token) => (token === "?" ? `$${++index}` : token)),
    params,
  };
};
export const encodeSqlValue = (value: unknown) => (Array.isArray(value) ? jsonStr(value) : encodeDocumentValue(value));
// Dates are persisted as epoch ms, but legacy rows may hold ISO strings; accept both.
export const decodeDateValue = (value: unknown) => {
  if (value === null || value === undefined) return value;
  if (typeof value === "number") return dayjs(value);
  const epoch = Number(value);
  return Number.isNaN(epoch) ? dayjs(value as never) : dayjs(epoch);
};

/** The condition no row meets. */
export const NO_ROW = "0 = 1";

export const jsonStr = (value: unknown) => JSON.stringify(sanitizeJson(value) ?? null);

// JSON.stringify writes U+0000 as `\u0000`; behind an odd run of backslashes the same six characters are text.
const nulEscape = /(?<!\\)(?:\\\\)*\\u0000/;

/** Postgres refuses U+0000 inside jsonb, so every mode refuses it — one app stores the same thing in each. */
export const assertStorableJson = (json: string, table: string) => {
  if (nulEscape.test(json))
    throw new DocumentStoreError(
      "unstorableValue",
      `Cannot store a string holding U+0000 (NUL) in "${table}": Postgres refuses it inside jsonb, so no database mode stores one`,
    );
  return json;
};

// The refused value is left out, as it may be a `field.secret`.
export const invalidField = (field: string, table: string) =>
  new Err.BadRequest("base.error.invalidField", { field }, { details: { model: table } });

/** Whether `value` holds a number or a date that JSON writes as `null`: NaN, an infinity, an invalid date. */
export const isLostInJson = (value: unknown): boolean => {
  if (typeof value === "number") return !Number.isFinite(value);
  if (!value || typeof value !== "object") return false;
  if (dayjs.isDayjs(value) || value instanceof Date) return Number.isNaN(value.valueOf());
  const held = value instanceof Map ? [...value.values()] : Array.isArray(value) ? value : Object.values(value);
  return held.some(isLostInJson);
};

/** The JSON `table` stores for `doc`, or a refusal of what would come back as another value. */
export const storableDoc = (doc: Record<string, unknown>, table: string) => {
  const lost = Object.keys(doc).find((key) => isLostInJson(doc[key]));
  if (lost) throw invalidField(lost, table);
  return assertStorableJson(jsonStr(doc), table);
};

/** Whether nothing stored can equal `value`, as `assertStorableJson` lets no string holding U+0000 in. */
export const isUnstorable = (value: unknown): boolean => {
  if (typeof value === "string") return value.includes("\0");
  if (Array.isArray(value)) return value.some(isUnstorable);
  return isJsonRecord(value) && Object.entries(value).some(([key, held]) => isUnstorable(key) || isUnstorable(held));
};

/** Whether `value` is an object or a list with one in it, whose keys were written in an order that says nothing. */
export const holdsObject = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(holdsObject);
  return !!value && typeof value === "object" && !(value instanceof Date) && !dayjs.isDayjs(value);
};

// `%` and `_` in the searched text are the text, not wildcards; both dialects are told `\` escapes them.
export const likePattern = (value: unknown) => `%${String(value).replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

export const BASE_COLUMN_LEAF: QueryLeafOps = {
  eq: (path: string, value) =>
    value === null
      ? { sql: `${quoteIdent(path)} IS NULL`, params: [] }
      : { sql: `${quoteIdent(path)} = ?`, params: [encodeSqlValue(value)] },
  ne: (path: string, value) =>
    value === null
      ? { sql: `${quoteIdent(path)} IS NOT NULL`, params: [] }
      : { sql: `${quoteIdent(path)} != ?`, params: [encodeSqlValue(value)] },
  compare: (path: string, op, value) => {
    const operators = { gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;
    return { sql: `${quoteIdent(path)} ${operators[op]} ?`, params: [encodeSqlValue(value)] };
  },
  between: (path: string, from, to) => ({
    sql: `(${quoteIdent(path)} >= ? AND ${quoteIdent(path)} <= ?)`,
    params: [encodeSqlValue(from), encodeSqlValue(to)],
  }),
  inList: (path: string, values) => ({
    sql: `${quoteIdent(path)} IN (${values.map(() => "?").join(", ")})`,
    params: values.map(encodeSqlValue),
  }),
  notInList: (path: string, values) => ({
    sql: `${quoteIdent(path)} NOT IN (${values.map(() => "?").join(", ")})`,
    params: values.map(encodeSqlValue),
  }),
  exists: (path: string) => ({ sql: `${quoteIdent(path)} IS NOT NULL`, params: [] }),
  missing: (path: string) => ({ sql: `${quoteIdent(path)} IS NULL`, params: [] }),
  empty: (path: string) => ({ sql: `${quoteIdent(path)} IS NULL`, params: [] }),
  arrayHas: (path: string, value) => ({
    sql: `EXISTS (SELECT 1 FROM json_each(${quoteIdent(path)}) WHERE json_each.value = ?)`,
    params: [encodeSqlValue(value)],
  }),
  contains: (path: string, value) => ({ sql: `${quoteIdent(path)} LIKE ? ESCAPE '\\'`, params: [likePattern(value)] }),
};

export const quoteIdent = (identifier: string) => `"${identifier.replaceAll('"', '""')}"`;

/** The columns of a stored row, by name: a `*` would take those of a search joined to it as well. */
export const WHOLE_ROW = [...baseDocumentColumns, "_doc"].map(quoteIdent).join(", ");

const joinedBy = (parts: SqlFrag[], join: (texts: string[]) => string): SqlFrag => ({
  sql: `(${join(parts.map(({ sql }) => sql))})`,
  params: parts.flatMap(({ params }) => params),
});
export const joinedSql = (parts: SqlFrag[], joiner: "AND" | "OR") =>
  joinedBy(parts, (texts) => texts.join(` ${joiner} `));

const flatParts = 200;
const halvedText = (texts: string[], joiner: "AND" | "OR"): string => {
  if (texts.length <= flatParts) return texts.join(` ${joiner} `);
  const middle = texts.length >> 1;
  return `(${halvedText(texts.slice(0, middle), joiner)}) ${joiner} (${halvedText(texts.slice(middle), joiner)})`;
};
//? SQLite alone refuses an expression 1,000 deep, and there `a OR b OR c` is as deep as it is long.
export const halvedSql = (parts: SqlFrag[], joiner: "AND" | "OR") =>
  joinedBy(parts, (texts) => halvedText(texts, joiner));

/** The text of a Postgres array, each item quoted: an item then holds a comma, a brace or the word NULL as itself. */
export const arrayLiteral = (items: (string | null)[]) =>
  `{${items.map((item) => (item === null ? "NULL" : `"${item.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`)).join(",")}}`;

const sqlLiteral = (value: unknown) => {
  if (value === null) return "NULL";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "bigint" || (typeof value === "number" && Number.isFinite(value))) return String(value);
  if (typeof value === "string") return `'${value.replaceAll("'", "''")}'`;
  throw new DocumentStoreError("invalidQuery", `Cannot write ${String(value)} into SQL as a literal`);
};

// DDL binds no parameter on either dialect, so each `?` outside a quoted span becomes its value's literal.
export const inlineParams = (sql: string, params: unknown[]) => {
  let next = 0;
  const text = sql.replace(placeholders, (token) => {
    if (token !== "?") return token;
    if (next >= params.length)
      throw new DocumentStoreError("invalidQuery", `More placeholders than the ${params.length} values in: ${sql}`);
    return sqlLiteral(params[next++]);
  });
  if (next !== params.length)
    throw new DocumentStoreError("invalidQuery", `${params.length} values for ${next} placeholders in: ${sql}`);
  return text;
};

//? Quoted only where a bare name reads as something else: index and trigger texts hold these paths, and one spelled
//? anew is a changed index, which the next start rebuilds.
export const jsonPath = (path: ModelPathRef) => {
  //? SQLite reads the first item at `list[0]`, which a path written out may ask for and a key of a `Map` never does.
  const isMisread = (step: string) => !step || (typeof path !== "string" && /[.[]/.test(step));
  const nameOf = (step: string) => {
    const json = JSON.stringify(step);
    return isMisread(step) || json !== `"${step}"` ? spellEscapes(json) : step;
  };
  return ModelPath.stepsOf(path).reduce<string>(
    (text, step) => (typeof step === "number" ? `${text}[${step}]` : `${text}.${nameOf(step)}`),
    "$",
  );
};

//? SQLite 3.43, which macOS 15 has, takes a key in a path for the very text the JSON holds, up to the first `"`. A key
//? JSON writes with an escape is thus looked for in a text that spells the escapes of `"` and `\` another way.
export const spellEscapes = (json: string) => json.replaceAll("\\\\", "\\u005c").replaceAll('\\"', "\\u0022");
/** Whether `path` names a key JSON writes with an escape: it leads somewhere in `spelledJson(doc)` alone. */
export const isSpelled = (path: ModelPathRef) => jsonPath(path).includes("\\");
export const spelledJson = (json: string) => `replace(replace(${json}, '\\\\', '\\u005c'), '\\"', '\\u0022')`;
/** The JSON as every other write leaves it. */
export const respelledJson = (json: string) =>
  `replace(replace(${spelledJson(json)}, '\\u0022', '\\"'), '\\u005c', '\\\\')`;
/** What the JSON functions of SQLite find `path` of `doc` by. */
export const jsonAt = (doc: string, path: ModelPathRef) =>
  `${isSpelled(path) ? spelledJson(doc) : doc}, ${jsonPathSql(path)}`;
export const jsonPathSql = (path: ModelPathRef) => `'${jsonPath(path).replaceAll("'", "''")}'`;

/** @internal */
export const stableJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, val]) => `${JSON.stringify(key)}:${stableJson(val)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
};

/** @internal Stored in `_akan_meta`, so a changed schema definition is detected without migrations. */
export const descriptorHash = async (value: unknown) => {
  const bytes = new TextEncoder().encode(stableJson(value));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
};
