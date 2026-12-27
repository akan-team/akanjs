import { dayjs, FIELD_META } from "akanjs/base";
import { defaultPlanOf, FieldPlan, type FieldProps, hasMissingFieldValue, missingFieldValue } from "akanjs/constant";
import { baseDocumentColumns, type DatabaseModel, sanitizeJson } from "akanjs/document";
import { UnsetFields } from "../../../common/unsetFields";
import { DocumentStoreError } from "../../documentStoreError";
import { decodeFieldValue, normalizeWriteValue } from "./fieldValues";
import { ProjectedColumns } from "./ProjectedColumns";
import type { QueryCompiler } from "./QueryCompiler";
import { type StoredRow, StoredRows } from "./StoredRows";
import type {
  DocumentRecord,
  MutableDocumentRecord,
  ProjectedSqliteDocumentRow,
  ProjectionOption,
  SqlDialect,
  SqliteDocumentRow,
} from "./types";
import { assertStorableJson, encodeSqlValue, invalidField, isLostInJson } from "./values";
import type { WrittenDates } from "./WrittenDates";

export interface DocumentRowCodecOptions {
  database: DatabaseModel;
  table: string;
  dialect: SqlDialect;
  compiler: QueryCompiler;
  dates: WrittenDates;
}

export class DocumentRowCodec {
  static readonly #keptProjections = 64;
  readonly #database: DatabaseModel;
  readonly #table: string;
  readonly #dialect: SqlDialect;
  readonly #compiler: QueryCompiler;
  readonly #dates: WrittenDates;
  #undeclared: Set<string> | null = null;
  #projections: { generation: number; whole?: ProjectedColumns | null; named: Map<string, ProjectedColumns> } | null =
    null;

  constructor({ database, table, dialect, compiler, dates }: DocumentRowCodecOptions) {
    this.#database = database;
    this.#table = table;
    this.#dialect = dialect;
    this.#compiler = compiler;
    this.#dates = dates;
  }

  /** `stored` is the document as its row was read: what that row holds nothing for does not refuse the write. */
  prepareDocument(data: DocumentRecord, stored?: DocumentRecord) {
    const declared = defaultPlanOf(this.#database.doc[FIELD_META], "write");
    const doc: MutableDocumentRecord = {};
    for (const entry of FieldPlan.of(this.#database.doc).entries) {
      const { key, field: props } = entry;
      const value = data[key];
      if (value === undefined) {
        if (hasMissingFieldValue(declared, key)) {
          doc[key] = missingFieldValue(declared, key, data);
        } else if (!props.nullable && entry.kind !== "computed" && !["removedAt"].includes(key)) {
          if (["id", "createdAt", "updatedAt"].includes(key)) continue;
          throw new DocumentStoreError("invalidDocument", `Missing required field: ${key}`);
        }
      } else if (value === null && !props.nullable && !DocumentRowCodec.#isLeftEmpty(key, value, stored)) {
        throw new DocumentStoreError("invalidDocument", `Field is not nullable: ${key}`);
      } else {
        doc[key] = value;
      }
      if (doc[key] !== undefined && doc[key] !== null) {
        doc[key] = normalizeWriteValue(doc[key], entry);
      }
      if (doc[key] === undefined || doc[key] === null || DocumentRowCodec.#isValid(doc[key], props, doc)) continue;
      if (!DocumentRowCodec.#isLeftEmpty(key, value, stored)) throw invalidField(key, this.#table);
      //? Read as a default the field itself does not take, such as "" for an enum: written, it would refuse the next save.
      doc[key] = null;
    }
    return { ...data, ...doc };
  }

  static #isValid(value: unknown, props: FieldProps, doc: MutableDocumentRecord) {
    const allowed = props.enum as { has: (value: unknown) => boolean } | undefined;
    const isAllowed = (each: unknown) => each === undefined || !!allowed?.has(each);
    if (allowed && !(Array.isArray(value) ? value : [value]).every(isAllowed)) return false;
    const validate = props.validate as ((value: unknown, doc: MutableDocumentRecord) => boolean) | undefined;
    return !validate || !!validate(value, doc);
  }

  static #isLeftEmpty(key: string, value: unknown, stored?: DocumentRecord) {
    const read = (stored as Record<symbol, StoredRow | undefined> | undefined)?.[StoredRows.storedRow];
    if (!read || !Object.is(value, stored?.[key])) return false;
    return ((JSON.parse(read._doc) as DocumentRecord)[key] ?? null) === null;
  }

  /** Refuses a number or date that would be stored as none, unless `stored`, the row as it was read, held none either. */
  assertStorable(doc: MutableDocumentRecord, stored?: DocumentRecord) {
    this.#dates.settle(doc, stored);
    for (const [key, value] of Object.entries(doc))
      if (isLostInJson(value) && !isLostInJson(stored?.[key])) throw invalidField(key, this.#table);
  }

  toRow({ id, createdAt, updatedAt, removedAt, ...payload }: DocumentRecord) {
    return {
      id,
      createdAt: Number(encodeSqlValue(createdAt ?? dayjs())),
      updatedAt: Number(encodeSqlValue(updatedAt ?? dayjs())),
      removedAt: removedAt ? Number(encodeSqlValue(removedAt)) : null,
      _doc: assertStorableJson(JSON.stringify(sanitizeJson(payload)), this.#table),
    };
  }

  fromRow(row: SqliteDocumentRow) {
    const rawDoc: unknown = row._doc;
    const raw = typeof rawDoc === "string" ? JSON.parse(rawDoc) : (rawDoc as Record<string, unknown>);
    const { payload, standIns } = this.#decodeDocumentPayload(raw);
    const doc = {
      id: row.id,
      createdAt: dayjs(Number(row.createdAt)),
      updatedAt: dayjs(Number(row.updatedAt)),
      removedAt: row.removedAt ? dayjs(Number(row.removedAt)) : undefined,
      ...payload,
    };
    return standIns ? UnsetFields.note(doc, standIns) : doc;
  }

  /** Whether `field` is required and declares no default, so that a row without it reads as a value nobody chose. */
  #isUndeclared(field: string) {
    if (!this.#undeclared) {
      const declared = defaultPlanOf(this.#database.doc[FIELD_META], "write");
      this.#undeclared = new Set(
        FieldPlan.of(this.#database.doc).entries.flatMap(({ key, kind, field }) =>
          field.nullable || kind === "computed" || hasMissingFieldValue(declared, key) ? [] : [key],
        ),
      );
    }
    return this.#undeclared.has(field);
  }

  #normalizeProjection(select: ProjectionOption): string[] | null {
    if (!select) return null;
    const fields = Object.entries(select)
      .filter(([, included]) => included)
      .map(([field]) => field);
    return [...new Set(fields.filter((field) => field !== "_doc"))];
  }

  /** The columns a read of `select` takes, or null for one that takes the row as it is stored. */
  projectionOf(select: ProjectionOption): ProjectedColumns | null {
    const { generation } = FieldPlan;
    if (this.#projections?.generation !== generation) this.#projections = { generation, named: new Map() };
    const known = this.#projections;
    const fields = this.#normalizeProjection(select);
    if (!fields) {
      if (known.whole === undefined) known.whole = this.#withoutUnselected();
      return known.whole;
    }
    const key = JSON.stringify(fields);
    const kept = known.named.get(key);
    if (kept) return kept;
    if (known.named.size >= DocumentRowCodec.#keptProjections) known.named.clear();
    const columns = this.#columnsOf(fields);
    known.named.set(key, columns);
    return columns;
  }

  #columnsOf(fields: string[], leftOut?: string[]) {
    return new ProjectedColumns({
      fields,
      leftOut,
      plan: FieldPlan.of(this.#database.doc),
      dialect: this.#dialect,
      projectExpr: (field) => this.#compiler.projectExpr(field),
    });
  }

  #withoutUnselected(): ProjectedColumns | null {
    const entries = Object.entries(this.#database.doc[FIELD_META]).filter(([key]) => !baseDocumentColumns.has(key));
    const [taken, leftOut] = [true, false].map((isTaken) =>
      entries.flatMap(([key, field]) => ((field.getProps().select !== false) === isTaken ? [key] : [])),
    );
    return leftOut.length ? this.#columnsOf(taken, leftOut) : null;
  }

  fromProjectedRow(row: ProjectedSqliteDocumentRow, columns: ProjectedColumns) {
    const doc: DocumentRecord = {
      id: row.id,
      createdAt: dayjs(Number(row.createdAt)),
      updatedAt: dayjs(Number(row.updatedAt)),
      removedAt: row.removedAt ? dayjs(Number(row.removedAt)) : undefined,
    };
    let standIns: Record<string, unknown> | undefined;
    const defaults = defaultPlanOf(this.#database.doc[FIELD_META], "read");
    const values = columns.valuesOf(row);
    for (const [idx, { field, entry }] of columns.stored.entries()) {
      const value = values[idx];
      if (!entry) doc[field] = value ?? null;
      else if (value === undefined || (value === null && !entry.field.nullable)) {
        doc[field] = missingFieldValue(defaults, field, doc);
        if (this.#isUndeclared(field)) (standIns ??= {})[field] = doc[field];
      } else doc[field] = decodeFieldValue(value, entry);
    }
    return standIns ? UnsetFields.note(doc, standIns) : doc;
  }

  #decodeDocumentPayload(payload: Record<string, unknown>) {
    const plan = FieldPlan.of(this.#database.doc);
    const stored = defaultPlanOf(this.#database.doc[FIELD_META], "read");
    const result: Record<string, unknown> = {};
    let standIns: Record<string, unknown> | undefined;
    for (const entry of plan.entries) {
      const { key } = entry;
      if (baseDocumentColumns.has(key)) continue;
      const value = payload[key];
      if (value === undefined || (value === null && !entry.field.nullable)) {
        result[key] = missingFieldValue(stored, key, payload);
        if (this.#isUndeclared(key)) (standIns ??= {})[key] = result[key];
      } else result[key] = decodeFieldValue(value, entry);
    }
    for (const [key, value] of Object.entries(payload)) {
      if (key in result || baseDocumentColumns.has(key)) continue;
      const entry = plan.entryOf(key);
      result[key] = entry ? decodeFieldValue(value, entry) : value;
    }
    return { payload: result, standIns };
  }
}
