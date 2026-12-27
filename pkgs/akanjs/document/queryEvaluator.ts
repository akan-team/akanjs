import type { FieldObject } from "akanjs/constant";
import { UnsetFields } from "../common/unsetFields";
import {
  baseDocumentColumns,
  type DocumentQuery,
  type DocumentQueryNode,
  type DocumentQueryOperator,
  encodeDocumentValue,
  fieldValueProblem,
  isDocumentQueryNode,
  isNoValue,
  operatorShorthandOf,
  queryNodeProblem,
  sanitizeJson,
} from "./documentQuery";
import { DocumentQueryError } from "./documentQueryError";
import { ModelPath, type ModelPathRef } from "./modelPath";

/**
 * A document as stored: base columns plus one JSON payload. Evaluated against this, not a hydrated model, whose filled
 * defaults, `Dayjs` dates and materialized `undefined` keys would each change an answer the SQL gives.
 */
export interface DocumentRowView {
  id: unknown;
  createdAt: unknown;
  updatedAt: unknown;
  removedAt: unknown;
  doc: Record<string, unknown>;
}

export interface EqualityConjunct {
  path: string;
  keys: string[];
}

interface PathValue {
  /** `json_type(...) IS NOT NULL` — the key is in the stored JSON, whatever it holds. */
  present: boolean;
  /** What `json_extract(...)` yields: a SQL scalar, or JSON text for an object or array. */
  value: unknown;
  /** The value before `json_extract` flattening. `json_each` iterates this one. */
  raw: unknown;
}

/**
 * Answers "does this document match this query" in memory for live sync, mirroring SQLite rather than JavaScript: a
 * disagreement with `QueryCompiler` is a quietly wrong list, never an error (`queryEvaluator.parity.test.ts`).
 */
export class DocumentQueryEvaluator {
  readonly #fields: FieldObject;

  constructor(fields: FieldObject = {}) {
    this.#fields = fields;
  }

  /**
   * Why a query cannot be evaluated in memory, or null: `raw` SQL, an fts5 `search`, or `exists`/`missing` on a
   * `_doc` field (a read-back document has its nullable fields materialized as `null`). Refusing is the signal's call.
   */
  static unevaluableReason(query: DocumentQuery | undefined): string | null {
    if (!query || typeof query !== "object") return null;
    if (isDocumentQueryNode(query)) {
      const problem = queryNodeProblem(query);
      if (problem) return problem;
      if (query.kind === "raw") return "q.raw() carries SQL that only the database can run";
      if (query.kind === "search") return "q.search() compiles to a full-text JOIN with no in-memory equivalent";
      if (query.kind === "all" || query.kind === "any")
        return query.queries.reduce<string | null>(
          (found, sub) => found ?? DocumentQueryEvaluator.unevaluableReason(sub),
          null,
        );
      if (query.kind === "not") return DocumentQueryEvaluator.unevaluableReason(query.query);
      return null;
    }
    return Object.entries(query).reduce<string | null>(
      (found, [path, value]) => found ?? DocumentQueryEvaluator.#unevaluableField(path, value),
      null,
    );
  }

  static #unevaluableField(path: string, value: unknown): string | null {
    const problem = fieldValueProblem(path, value);
    if (problem) return problem;
    const shorthand = operatorShorthandOf(value);
    if (shorthand)
      return shorthand.reduce<string | null>(
        (found, node) => found ?? DocumentQueryEvaluator.#unevaluableField(path, node),
        null,
      );
    if (!value || typeof value !== "object" || baseDocumentColumns.has(path)) return null;
    if (isDocumentQueryNode(value))
      return value.kind === "op" && (value.op === "exists" || value.op === "missing")
        ? `${path}: exists/missing asks whether the key is in the stored JSON, which a document in hand cannot answer — use q.empty()`
        : null;
    return Object.entries(value).reduce<string | null>(
      (found, [key, held]) =>
        found ?? (held && typeof held === "object" ? DocumentQueryEvaluator.#unevaluableField(key, held) : null),
      null,
    );
  }

  /** Splits a saved document into the row shape above, mirroring `DocumentRowCodec.toRow`, without its stand-ins. */
  static rowViewOf(document: Record<string, unknown>): DocumentRowView {
    const { id, createdAt, updatedAt, removedAt, ...payload } = document;
    for (const field of UnsetFields.of(document)) payload[field] = null;
    return {
      id: id ?? null,
      createdAt: createdAt === undefined ? null : Number(encodeDocumentValue(createdAt)),
      updatedAt: updatedAt === undefined ? null : Number(encodeDocumentValue(updatedAt)),
      removedAt: removedAt ? Number(encodeDocumentValue(removedAt)) : null,
      doc: (sanitizeJson(payload) ?? {}) as Record<string, unknown>,
    };
  }

  evaluate(query: DocumentQuery | undefined, row: DocumentRowView): boolean {
    return this.#answers(query, row, true);
  }

  /**
   * Whether SQL answers `query` with `answer`. A comparison with a field that has no value is neither true nor false
   * there, and `NOT` leaves it so: the row is out of `q.not()` of the comparison as it is out of the comparison.
   */
  #answers(query: DocumentQuery | undefined, row: DocumentRowView, answer: boolean): boolean {
    if (!query || typeof query !== "object") return answer;
    if (isDocumentQueryNode(query)) return this.#nodeAnswers(query, row, answer);
    const conditions = Object.entries(query);
    return answer
      ? conditions.every(([path, value]) => this.#fieldAnswers(path, value, row, answer))
      : conditions.some(([path, value]) => this.#fieldAnswers(path, value, row, answer));
  }

  equalityConjuncts(query: DocumentQuery | undefined): EqualityConjunct[] {
    if (!query || typeof query !== "object") return [];
    if (isDocumentQueryNode(query))
      return query.kind === "all" ? query.queries.flatMap((sub) => this.equalityConjuncts(sub)) : [];
    return Object.entries(query).flatMap(([path, value]) => this.#conjunctsAt(path, value));
  }

  /** Equal to an operand's key whenever `#compare` finds the two equal, so an index probed with it misses no match. */
  static keyAt(path: ModelPathRef, row: DocumentRowView): string | null {
    return DocumentQueryEvaluator.#keyOf(DocumentQueryEvaluator.#read(path, row).value);
  }

  #conjunctsAt(path: string, value: unknown): EqualityConjunct[] {
    if (fieldValueProblem(path, value) || this.#isArrayField(path)) return [];
    if (isDocumentQueryNode(value))
      return value.kind === "op" ? DocumentQueryEvaluator.#conjunctOf(path, value.op, value.value) : [];
    const shorthand = operatorShorthandOf(value);
    if (shorthand) return shorthand.flatMap((node) => DocumentQueryEvaluator.#conjunctOf(path, node.op, node.value));
    return DocumentQueryEvaluator.#conjunctOf(path, "eq", value);
  }

  static #conjunctOf(path: string, op: string, operand: unknown): EqualityConjunct[] {
    const operands = op === "eq" ? [operand] : op === "oneOf" && Array.isArray(operand) ? operand : [];
    const keys = operands.flatMap((item) => DocumentQueryEvaluator.#keyOf(DocumentQueryEvaluator.#encode(item)) ?? []);
    return keys.length ? [{ path, keys: [...new Set(keys)] }] : [];
  }

  static #keyOf(value: unknown): string | null {
    const kind = DocumentQueryEvaluator.#classOf(value);
    return kind === 0 ? null : kind === 1 ? `n:${Number(value)}` : `s:${String(value)}`;
  }

  #nodeAnswers(node: DocumentQueryNode, row: DocumentRowView, answer: boolean): boolean {
    const problem = queryNodeProblem(node);
    if (problem) throw new DocumentQueryError("invalidQuery", problem);
    switch (node.kind) {
      case "all":
      case "any": {
        // An empty `all`/`any` compiles to `1 = 1`, so both are vacuously true rather than following boolean algebra.
        if (!node.queries.length) return answer;
        const asks = (sub: DocumentQuery) => this.#answers(sub, row, answer);
        return (node.kind === "all") === answer ? node.queries.every(asks) : node.queries.some(asks);
      }
      case "not":
        return this.#answers(node.query, row, !answer);
      case "raw":
      case "search":
        throw new DocumentQueryError(
          "unevaluableQuery",
          `Query cannot be evaluated in memory: ${DocumentQueryEvaluator.unevaluableReason(node)}`,
        );
      case "op":
        throw new DocumentQueryError("invalidQuery", "Operator nodes must be attached to a document path");
    }
  }

  #fieldAnswers(path: string, value: unknown, row: DocumentRowView, answer: boolean): boolean {
    const problem = fieldValueProblem(path, value);
    if (problem) throw new DocumentQueryError("invalidQuery", problem);
    if (isDocumentQueryNode(value) && value.kind === "op")
      return this.#operator(path, value.op, value.value, row) === answer;
    const shorthand = operatorShorthandOf(value);
    if (shorthand) {
      const asks = (node: DocumentQueryNode) => this.#fieldAnswers(path, node, row, answer);
      return answer ? shorthand.every(asks) : shorthand.some(asks);
    }
    // A bare value on an array field means membership, not equality — the same shorthand the compiler applies.
    const isMember = this.#isArrayField(path) && !Array.isArray(value);
    return this.#operator(path, isMember ? "has" : "eq", value, row) === answer;
  }

  /** What SQL answers; null, as there, for a comparison with a field that has no value. */
  #operator(path: string, op: DocumentQueryOperator, operand: unknown, row: DocumentRowView): boolean | null {
    const isBase = baseDocumentColumns.has(path);
    const read = DocumentQueryEvaluator.#read(ModelPath.read(this.#fields, path).at, row);
    const isEmpty = read.value === null;
    switch (op) {
      case "eq":
        if (operand === null) return isEmpty;
        return isEmpty ? null : this.#equalsAt(path, read.value, operand);
      case "ne":
        if (operand === null) return !isEmpty;
        return isEmpty ? null : !this.#equalsAt(path, read.value, operand);
      case "gt":
      case "gte":
      case "lt":
      case "lte": {
        const order = DocumentQueryEvaluator.#compare(read.value, DocumentQueryEvaluator.#encode(operand));
        if (order === null) return null;
        return op === "gt" ? order > 0 : op === "gte" ? order >= 0 : op === "lt" ? order < 0 : order <= 0;
      }
      case "between": {
        const [from, to] = operand as [unknown, unknown];
        const low = DocumentQueryEvaluator.#compare(read.value, DocumentQueryEvaluator.#encode(from));
        const high = DocumentQueryEvaluator.#compare(read.value, DocumentQueryEvaluator.#encode(to));
        return low === null || high === null ? null : low >= 0 && high <= 0;
      }
      case "oneOf":
        return this.#isListed(path, (operand as unknown[]) ?? [], read);
      case "notOneOf": {
        const isListed = this.#isListed(path, (operand as unknown[]) ?? [], read);
        return isListed === null ? null : !isListed;
      }
      case "exists":
      case "missing": {
        // A base column is always in the row, so this is the plain null check the compiler emits. Off the base
        // columns it is key absence, which `unevaluableReason` refuses ahead of time rather than guessing here.
        if (!isBase)
          throw new DocumentQueryError(
            "unevaluableQuery",
            `Query cannot be evaluated in memory: ${DocumentQueryEvaluator.#unevaluableField(path, { kind: "op", op })}`,
          );
        return op === "exists" ? !isEmpty : isEmpty;
      }
      case "empty":
        // A stored JSON null is present but empty, which is why this is not the same question as `missing`.
        return isBase ? isEmpty : !read.present || isEmpty;
      case "has":
        return this.#has(path, read, operand);
      case "contains":
        // SQLite's `LIKE` folds ASCII letters only, so "É" and "é" stay apart; `%` and `_` are escaped, not wildcards.
        if (isEmpty) return null;
        return DocumentQueryEvaluator.#foldAscii(String(read.value)).includes(
          DocumentQueryEvaluator.#foldAscii(String(operand)),
        );
    }
  }

  #isListed(path: string, values: unknown[], read: PathValue): boolean | null {
    if (this.#isArrayField(path)) return values.some((item) => this.#has(path, read, item));
    if (read.value === null) return values.every(isNoValue) ? false : null;
    return values.some((item) => this.#equalsAt(path, read.value, item));
  }

  #equalsAt(path: string, value: unknown, operand: unknown) {
    const spelled = ModelPath.isList(this.#fields, path) ? ModelPath.spelledList(operand) : [operand];
    return spelled.some((each) => DocumentQueryEvaluator.#equals(value, each));
  }

  /**
   * One value in the place of a list is a list of it. Where the model declares no list, an object is asked by its values.
   * A list asks for a list that holds each of its values.
   */
  #has(path: string, read: PathValue, operand: unknown): boolean {
    const { raw } = read;
    if (raw === null || raw === undefined) return false;
    const isList = ModelPath.isList(this.#fields, path);
    if (Array.isArray(operand))
      return (isList || Array.isArray(raw)) && operand.every((item) => this.#has(path, read, item));
    const items = Array.isArray(raw)
      ? raw
      : typeof raw === "object" && !isList
        ? Object.values(raw as Record<string, unknown>)
        : [raw];
    return items.some((item) => DocumentQueryEvaluator.#equals(DocumentQueryEvaluator.#extract(item), operand));
  }

  static #read(path: ModelPathRef, row: DocumentRowView): PathValue {
    if (typeof path === "string" && baseDocumentColumns.has(path)) {
      const value = (row as unknown as Record<string, unknown>)[path] ?? null;
      return { present: value !== null, value, raw: value };
    }
    let current: unknown = row.doc;
    for (const step of ModelPath.stepsOf(path)) {
      //? A name finds nothing in a list and a place nothing in an object, as in SQL.
      const isHeld =
        !!current &&
        typeof current === "object" &&
        Array.isArray(current) === (typeof step === "number") &&
        Object.hasOwn(current, step);
      if (!isHeld) return { present: false, value: null, raw: undefined };
      current = (current as Record<string | number, unknown>)[step];
    }
    if (current === undefined) return { present: false, value: null, raw: undefined };
    return { present: true, value: DocumentQueryEvaluator.#extract(current), raw: current };
  }

  #isArrayField(path: string): boolean {
    return !!this.#fields[path]?.isArray;
  }

  /** What `json_extract` yields for a stored value: booleans collapse to 1/0, containers come back as one JSON text. */
  static #extract(value: unknown): unknown {
    if (value === undefined || value === null) return null;
    if (typeof value === "boolean") return value ? 1 : 0;
    if (typeof value === "object") return DocumentQueryEvaluator.#wholeOf(value);
    return value;
  }

  /** One text for an object whatever order its keys were written in, as both databases compare it. */
  static #wholeOf(value: unknown): string {
    return JSON.stringify(value, (_key, held: unknown) =>
      held && typeof held === "object" && !Array.isArray(held)
        ? Object.fromEntries(Object.entries(held).sort(([a], [b]) => (a < b ? -1 : 1)))
        : held,
    );
  }

  /** A query operand as the compiler binds it — dates to epoch ms, containers to one JSON text. */
  static #encode(operand: unknown): unknown {
    const plain = sanitizeJson(operand);
    const encoded = plain && typeof plain === "object" ? DocumentQueryEvaluator.#wholeOf(plain) : plain;
    if (typeof encoded === "boolean") return encoded ? 1 : 0;
    if (encoded === undefined) return null;
    return encoded;
  }

  static #equals(value: unknown, operand: unknown): boolean {
    return DocumentQueryEvaluator.#compare(value, DocumentQueryEvaluator.#encode(operand)) === 0;
  }

  // SQLite's ordering: NULL < every number < every text, and classes never compare equal, so a wrong type matches
  // nothing rather than coercing its way to a match like JavaScript's `<`.
  static #compare(left: unknown, right: unknown): number | null {
    const leftClass = DocumentQueryEvaluator.#classOf(left);
    const rightClass = DocumentQueryEvaluator.#classOf(right);
    if (leftClass === 0 || rightClass === 0) return null;
    if (leftClass !== rightClass) return leftClass < rightClass ? -1 : 1;
    if (leftClass === 1) return Number(left) === Number(right) ? 0 : Number(left) < Number(right) ? -1 : 1;
    return DocumentQueryEvaluator.#compareText(String(left), String(right));
  }

  static #classOf(value: unknown): 0 | 1 | 2 {
    if (value === null || value === undefined) return 0;
    if (typeof value === "number" || typeof value === "bigint") return 1;
    if (typeof value === "boolean") return 1;
    return 2;
  }

  // By code point, i.e. UTF-8 byte order and SQLite's BINARY collation; JavaScript's `<` compares UTF-16 code units,
  // which puts supplementary-plane characters below U+E000.
  static #compareText(left: string, right: string): number {
    const leftPoints = [...left];
    const rightPoints = [...right];
    const shared = Math.min(leftPoints.length, rightPoints.length);
    for (let idx = 0; idx < shared; idx += 1) {
      const a = leftPoints[idx].codePointAt(0) ?? 0;
      const b = rightPoints[idx].codePointAt(0) ?? 0;
      if (a !== b) return a < b ? -1 : 1;
    }
    return leftPoints.length === rightPoints.length ? 0 : leftPoints.length < rightPoints.length ? -1 : 1;
  }

  static #foldAscii(text: string) {
    return text.replace(/[A-Z]/g, (char) => char.toLowerCase());
  }
}
