import { type Dayjs, dayjs } from "akanjs/base";
import { isValidDate, plainFieldsOf } from "akanjs/common";
import { RequestValue } from "akanjs/constant";
import { DocumentQueryError } from "./documentQueryError";

export type DocumentId = string & { readonly __brand: "DocumentId" };

const documentIdProcessRandom = crypto.getRandomValues(new Uint8Array(5));
let documentIdCounter = crypto.getRandomValues(new Uint8Array(3)).reduce((count, byte) => (count << 8) + byte, 0);

const hex = (bytes: Uint8Array) => [...bytes].reduce((acc, byte) => acc + byte.toString(16).padStart(2, "0"), "");

export const createDocumentId = (now = Date.now()): DocumentId => {
  const timestampHex = Math.floor(now / 1000)
    .toString(16)
    .padStart(8, "0");
  const processHex = hex(documentIdProcessRandom);
  documentIdCounter = (documentIdCounter + 1) & 0xffffff;
  const counterHex = documentIdCounter.toString(16).padStart(6, "0");
  return `${timestampHex}${processHex}${counterHex}` as DocumentId;
};

export const isDocumentId = (value: unknown): value is DocumentId =>
  typeof value === "string" && /^[0-9a-f]{24}$/i.test(value);

export type DocumentPrimitive = string | number | boolean | null | Dayjs | Date;
export type DocumentPath<T = any> = Extract<keyof T, string> | (string & {});

// The fts5 index columns in the order `bm25()` weights them positionally. `thumb` is mirrored for rendering a hit
// but never indexed, so it is absent here.
export const searchColumns = ["title", "desc", "tag", "filter"] as const;
export type SearchColumn = (typeof searchColumns)[number];

export interface DocumentSearchOptions {
  columns?: SearchColumn[];
  prefix?: boolean;
  weights?: number[];
}

export type DocumentQueryNode =
  | { kind: "all"; queries: DocumentQuery[] }
  | { kind: "any"; queries: DocumentQuery[] }
  | { kind: "not"; query: DocumentQuery }
  | { kind: "op"; op: DocumentQueryOperator; value?: unknown }
  | { kind: "raw"; sql: string; params: unknown[] }
  | ({ kind: "search"; text: string } & DocumentSearchOptions);

/** @internal The four real SQL columns. Everything else lives inside `_doc`, which is what makes the two compile differently. */
export const baseDocumentColumns = new Set(["id", "createdAt", "updatedAt", "removedAt"]);

const documentQueryOperators = [
  "eq",
  "ne",
  "oneOf",
  "notOneOf",
  "gt",
  "gte",
  "lt",
  "lte",
  "between",
  "exists",
  "missing",
  "empty",
  "has",
  "contains",
] as const;
export type DocumentQueryOperator = (typeof documentQueryOperators)[number];

/** @internal The operator-object shorthand's keys: `{ status: { oneOf: [...] } }` reaches the same operators as `q.oneOf`. */
export const queryOperatorKeys = new Set<string>(documentQueryOperators);

export type DocumentQueryValue =
  | DocumentPrimitive
  | DocumentPrimitive[]
  | DocumentQueryNode
  | undefined
  | Record<string, unknown>;

// A bare value at a path is shorthand for `set(value)`; the nodes compile to one atomic JSON expression, never a
// read-modify-write.
export type DocumentUpdateOperator =
  | "set"
  | "unset"
  | "inc"
  | "mul"
  | "min"
  | "max"
  | "push"
  | "pull"
  | "addToSet"
  | "setOnInsert";

export interface DocumentUpdateNode {
  kind: "update";
  op: DocumentUpdateOperator;
  value?: unknown;
}

export type DocumentUpdateValue =
  | DocumentUpdateNode
  | DocumentPrimitive
  | DocumentPrimitive[]
  | Record<string, unknown>
  | undefined;

export type DocumentUpdate<T = any> = {
  [K in DocumentPath<T>]?: DocumentUpdateValue;
};

/** Server-only: no endpoint or slice builds it from a request, so a caller can never widen a read to removed rows. */
export interface DocumentScopeOptions {
  withRemoved?: boolean;
}

export interface DocumentTouchOptions {
  /** `false` leaves `updatedAt` as stored, for bookkeeping that is no edit: a lease heartbeat, a mirrored snapshot. */
  touch?: boolean;
}

export interface DocumentSaveOptions<Field extends string = never> extends DocumentTouchOptions {
  /**
   * Refused with a 409 `base.error.changedMeanwhile` when a field this save changes is stored no longer as the document
   * read it. Nothing is written: `refresh()` the document, make the change on what it holds now and save again. Field
   * names compare those too, for a change that was only right while they held what was read.
   */
  refuseOverwrite?: boolean | readonly Field[];
}

export interface DocumentPurgeOptions {
  limit?: number;
}

export interface DocumentBatchOptions {
  /**
   * Writes at most 1,000 rows at a time and lets other requests in between, where one statement for very many rows
   * would hold them all up. Each batch is stored by itself, so an error midway leaves the rows before it written and
   * tells their number as `writtenRows`: run it again for those that still match. Refused inside a transaction.
   */
  batches?: boolean;
}

export interface DocumentUpdateOptions extends DocumentScopeOptions, DocumentTouchOptions {
  upsert?: boolean;
}

const updateOp = (op: DocumentUpdateOperator, value?: unknown): DocumentUpdateNode => ({ kind: "update", op, value });

export const createDocumentUpdateHelper = () => ({
  set: (value: unknown) => updateOp("set", value),
  unset: () => updateOp("unset"),
  inc: (by = 1) => updateOp("inc", by),
  mul: (by: number) => updateOp("mul", by),
  min: (value: unknown) => updateOp("min", value),
  max: (value: unknown) => updateOp("max", value),
  push: (value: unknown) => updateOp("push", value),
  pull: (value: unknown) => updateOp("pull", value),
  addToSet: (value: unknown) => updateOp("addToSet", value),
  setOnInsert: (value: unknown) => updateOp("setOnInsert", value),
});

export type DocumentUpdateHelper = ReturnType<typeof createDocumentUpdateHelper>;

/** @internal */
export const documentUpdateHelper = createDocumentUpdateHelper();

export type DocumentUpdateBuilder<T = any> = (helper: DocumentUpdateHelper) => DocumentUpdate<T>;
export type DocumentUpdateInput<T = any> = DocumentUpdate<T> | DocumentUpdateBuilder<T>;

/** @internal */
export const resolveDocumentUpdate = <T>(update: DocumentUpdateInput<T>): DocumentUpdate<T> =>
  typeof update === "function" ? update(documentUpdateHelper) : update;

/** @internal */
export const isDocumentUpdateNode = (value: unknown): value is DocumentUpdateNode =>
  !!value && typeof value === "object" && (value as { kind?: unknown }).kind === "update";

export type DocumentQuery<T = any> =
  | DocumentQueryNode
  | {
      [K in DocumentPath<T>]?: DocumentQueryValue;
    };

// A model may declare its own `kind` field, so `{ kind: "image" }` is a field query; only a node's whole shape is a
// node. The shape alone is enough for the combinators and operators, which framework code and callers build as literals.
/** @internal */
export const isDocumentQueryNode = (value: unknown): value is DocumentQueryNode => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const node = value as Record<string, unknown>;
  const fits = (...keys: string[]) => Object.keys(node).every((key) => key === "kind" || keys.includes(key));
  switch (node.kind) {
    case "all":
    case "any":
      return Array.isArray(node.queries) && fits("queries");
    case "not":
      return !!node.query && typeof node.query === "object" && fits("query");
    case "op":
      return typeof node.op === "string" && queryOperatorKeys.has(node.op) && fits("op", "value");
    case "raw":
      return typeof node.sql === "string" && Array.isArray(node.params) && fits("sql", "params");
    case "search":
      return typeof node.text === "string" && fits("text", "columns", "prefix", "weights");
    default:
      return false;
  }
};

// `raw` and `search` must also come from `q`: JSON can spell either shape, and `raw` reaches the SQL text as written.
// Interned, since a built main.js and server.js each bundle this module and a node built in one compiles in the other.
const builtNodeKey = Symbol.for("akanjs.document.builtQueryNodes");
const builtNodeHolder = globalThis as unknown as Record<symbol, WeakSet<object> | undefined>;
const builtNodes = builtNodeHolder[builtNodeKey] ?? new WeakSet<object>();
builtNodeHolder[builtNodeKey] = builtNodes;
const built = <Node extends DocumentQueryNode>(node: Node): Node => {
  builtNodes.add(node);
  return node;
};
/** @internal */
export const isBuiltQueryNode = (node: object) => builtNodes.has(node);

/** @internal */
export const queryNodeProblem = (node: DocumentQueryNode): string | null => {
  if (RequestValue.isFrom(node))
    return `A q.${node.kind}() condition arrived as a request value; build query conditions with q in code`;
  if ((node.kind === "raw" || node.kind === "search") && !isBuiltQueryNode(node))
    return `A q.${node.kind}() condition must be built by q.${node.kind}(); an object of the same shape is refused`;
  return null;
};

/** `undefined`, NaN and an invalid date: SQLite binds each as NULL and Postgres as a JSON `null`, which is a value there. */
const isMissingOperand = (value: unknown): boolean => {
  if (value === null || typeof value !== "object") return value === undefined || Number.isNaN(value);
  return (value instanceof Date || dayjs.isDayjs(value)) && Number.isNaN(value.valueOf());
};

/**
 * Whether no stored value equals it. A list leaves it out, on both databases and in `DocumentQueryEvaluator`: a list built
 * from optional values must not let in the rows without one, which `q.empty()` asks for.
 * @internal
 */
export const isNoValue = (value: unknown): boolean => value === null || isMissingOperand(value);

const rangeOperators = new Set<DocumentQueryOperator>(["gt", "gte", "lt", "lte", "between"]);
const refusalOf = (path: string, op: DocumentQueryOperator, operands: unknown[]): string | null => {
  //? With its nulls left out such a list would be an empty one, which every row meets: a purge would empty the table.
  const isAllNull = op === "notOneOf" && operands.every((operand) => operand === null);
  const at = operands.findIndex(
    (operand) => isMissingOperand(operand) || (operand === null && (isAllNull || rangeOperators.has(op))),
  );
  return at < 0
    ? null
    : `Nothing to compare "${path}" with: ${op} was given ${String(operands[at])}; leave the condition out when there is no value`;
};

/**
 * Why nothing can be compared with the operand, or null: a null has no place in an order, and for a missing operand
 * SQLite would find no row where Postgres finds every one that has a value.
 * @internal
 */
export const operandProblem = (path: string, op: DocumentQueryOperator, value: unknown): string | null => {
  if (op === "between") return refusalOf(path, op, Array.isArray(value) ? [value[0], value[1]] : [value]);
  if (op === "notOneOf") return Array.isArray(value) ? refusalOf(path, op, value) : null;
  return op === "eq" || op === "ne" || rangeOperators.has(op) ? refusalOf(path, op, [value]) : null;
};

const mongoOperators: Record<string, string> = {
  $eq: "eq",
  $ne: "ne",
  $in: "oneOf",
  $nin: "notOneOf",
  $gt: "gt",
  $gte: "gte",
  $lt: "lt",
  $lte: "lte",
  $exists: "exists",
  $regex: "contains",
};
//? Read as a value it is an object no row holds, so a filter ported from MongoDB would answer an empty list in silence.
const mongoOperatorProblem = (path: string, value: unknown): string | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const key = Object.keys(value).find((name) => Object.hasOwn(mongoOperators, name));
  return key ? `"${path}" is asked with ${key}, which is no operator here: use q.${mongoOperators[key]}()` : null;
};

/** @internal */
export const fieldValueProblem = (path: string, value: unknown): string | null => {
  // From code, `{ gte: 1 }` is a condition; from a caller it would replace the condition the code put on the field.
  if (
    RequestValue.isFrom(value) &&
    (isDocumentQueryNode(value) || Object.keys(value as object).some((key) => queryOperatorKeys.has(key)))
  )
    return `The value of "${path}" arrived in a request and holds query operators; build the condition with q from checked values`;
  if (isDocumentQueryNode(value)) {
    if (value.kind === "op") return operandProblem(path, value.op, value.value);
    if (value.kind === "raw" || value.kind === "search")
      return `q.${value.kind}() cannot be the value of "${path}"; put it beside the field's condition`;
    return `q.${value.kind}() cannot be the value of "${path}"; it combines whole conditions, as in q.${value.kind}({ ${path}: ... })`;
  }
  return mongoOperatorProblem(path, value) ?? operandProblem(path, "eq", value);
};

/** @internal */
export interface SqlFragment {
  sql: string;
  params: unknown[];
}

const op = (op: DocumentQueryOperator, value?: unknown): DocumentQueryNode => ({ kind: "op", op, value });

/** @internal */
export type DocumentOperatorNode = Extract<DocumentQueryNode, { kind: "op" }>;
const flagOperators: Record<string, [DocumentQueryOperator, DocumentQueryOperator]> = {
  exists: ["exists", "missing"],
  missing: ["missing", "exists"],
  empty: ["empty", "exists"],
};
/** @internal */
export const operatorShorthandOf = (value: unknown): DocumentOperatorNode[] | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const operators = value as Record<string, unknown>;
  const keys = Object.keys(operators).filter((key) => queryOperatorKeys.has(key));
  if (!keys.length) return null;
  return keys.map((key) => {
    // These three carry a boolean that selects the operator rather than a value to compare against.
    const flagged = flagOperators[key];
    if (flagged) return { kind: "op", op: flagged[operators[key] ? 0 : 1] };
    return { kind: "op", op: key as DocumentQueryOperator, value: operators[key] };
  });
};
const group =
  (kind: "all" | "any") =>
  (...queries: (DocumentQuery | null | undefined | false)[]): DocumentQueryNode => ({
    kind,
    queries: queries.filter(Boolean) as DocumentQuery[],
  });

export const createDocumentQueryHelper = () => ({
  all: group("all"),
  any: group("any"),
  not: (query: DocumentQuery): DocumentQueryNode => ({ kind: "not", query }),
  eq: (value: unknown) => op("eq", value),
  ne: (value: unknown) => op("ne", value),
  oneOf: (values: readonly unknown[]) => op("oneOf", [...values]),
  notOneOf: (values: readonly unknown[]) => op("notOneOf", [...values]),
  gt: (value: unknown) => op("gt", value),
  gte: (value: unknown) => op("gte", value),
  lt: (value: unknown) => op("lt", value),
  lte: (value: unknown) => op("lte", value),
  between: (from: unknown, to: unknown) => op("between", [from, to]),
  exists: (path: string) => ({ [path]: op("exists") }),
  // `missing` is key absence, not "no value": a document read back and saved carries an explicit null the read
  // materialized. `empty` covers both.
  missing: (path: string) => ({ [path]: op("missing") }),
  empty: (path: string) => ({ [path]: op("empty") }),
  has: (value: unknown) => op("has", value),
  contains: (value: unknown) => op("contains", value),
  raw: (sql: string, params: unknown[] = []): DocumentQueryNode => built({ kind: "raw", sql, params }),
  // A pure descriptor: the compiler decides whether search is available, so a filter still builds with it off.
  search: (text: string, options: DocumentSearchOptions = {}): DocumentQueryNode =>
    built({
      kind: "search",
      text,
      ...options,
    }),
  when: (condition: unknown, query: DocumentQuery): DocumentQuery => (condition ? query : {}),
});

export type DocumentQueryHelper = ReturnType<typeof createDocumentQueryHelper>;

export const documentQueryHelper = createDocumentQueryHelper();

/** @internal */
export const encodeDocumentValue = (value: unknown): unknown => {
  if (value === undefined || value === null) return value;
  if (dayjs.isDayjs(value)) return value.valueOf();
  if (value instanceof Date) return value.getTime();
  if (Array.isArray(value)) return value.map(encodeDocumentValue);
  if (typeof value === "object") return JSON.stringify(sanitizeJson(value));
  return value;
};

/** @internal */
export const sanitizeJson = (value: unknown): unknown => {
  if (value === undefined || value === null) return value;
  if (dayjs.isDayjs(value)) return value.valueOf();
  if (value instanceof Date) return value.getTime();
  if (value instanceof Map)
    return Object.fromEntries([...value.entries()].map(([key, val]) => [key, sanitizeJson(val)]));
  if (Array.isArray(value)) return value.map(sanitizeJson).filter((item) => item !== undefined);
  if (typeof value !== "object") return value;
  const isPlain = Object.getPrototypeOf(value) === Object.prototype;
  const entries = Object.entries(isPlain ? value : plainFieldsOf(value)).flatMap(([key, val]: [string, unknown]) => {
    if (["__proto__", "constructor", "prototype"].includes(key)) {
      throw new DocumentQueryError("invalidQuery", `Unsafe JSON key: ${key}`);
    }
    const sanitized = sanitizeJson(val);
    return sanitized === undefined ? [] : [[key, sanitized] as const];
  });
  return Object.fromEntries(entries);
};

const convertOperatorValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map((v) => convertOperatorValue(v));
  if (!value) return value;
  if (isValidDate(value as Date)) return dayjs(value as Date).valueOf();
  if (typeof value !== "object" || value.constructor !== Object) return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, value]) => [key, convertOperatorValue(value)]),
  );
};
/** @internal */
export const convertAggregateMatch = (query: unknown) =>
  Object.fromEntries(
    Object.entries(query as Record<string, unknown>).map(([key, value]) => [key, convertOperatorValue(value)]),
  );
