import { Any, type Cls, FIELD_META, Float, getNonArrayModel, ID, Int, PrimitiveRegistry } from "akanjs/base";
import {
  type DefaultPlan,
  defaultPlanOf,
  type FieldObject,
  FieldPlan,
  type FieldPlanEntry,
  missingFieldValue,
} from "akanjs/constant";

/** A stored value as the JSON text a list answers it with; `null` when only the document path can answer it. */
export type WireWriter = (value: unknown) => string | null;

interface ScalarOwner {
  [FIELD_META]: FieldObject;
}

const maxDateMs = 8.64e15;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const writeDate: WireWriter = (value) =>
  typeof value === "number" && Math.abs(value) <= maxDateMs ? `"${new Date(value).toISOString()}"` : null;

const primitiveWriters = new Map<unknown, WireWriter>([
  [String, (value) => (typeof value === "string" ? JSON.stringify(value) : null)],
  [ID, (value) => (typeof value === "string" && (value === "" || ID.validate(value)) ? `"${value}"` : null)],
  [Int, (value) => (Number.isSafeInteger(value) ? String(value) : null)],
  [Float, (value) => (Number.isFinite(value) ? String(value) : null)],
  [Boolean, (value) => (value === true ? "true" : value === false ? "false" : null)],
  [Date, writeDate],
  [Any, (value) => JSON.stringify(value)],
]);

const listWriterOf =
  (write: WireWriter): WireWriter =>
  (value) => {
    if (!Array.isArray(value)) return null;
    let text = "[";
    for (let idx = 0; idx < value.length; idx++) {
      const item: unknown = value[idx];
      const itemText = item === null ? null : write(item);
      if (itemText === null) return null;
      text += idx ? `,${itemText}` : itemText;
    }
    return `${text}]`;
  };

const writeMap: WireWriter = (value) => (isRecord(value) ? JSON.stringify(value) : null);
const dateMapWriterOf =
  (write: WireWriter): WireWriter =>
  (value) => {
    if (!isRecord(value)) return null;
    const parts: string[] = [];
    for (const [key, item] of Object.entries(value)) {
      const text = item === null ? "null" : write(item);
      if (text === null) return null;
      parts.push(`${JSON.stringify(key)}:${text}`);
    }
    return `{${parts.join(",")}}`;
  };

interface WireFieldTexts {
  /** What a stored `null` is answered as; `null` leaves the row to the document path. */
  onNull: string | null;
  /** What a key the row lacks is answered as; `null` leaves the row to the document path. */
  onMissing: string | null;
}

/** One field of an answered row, written because its plan names it public; whatever else a row holds is never read. */
export class WireField {
  readonly key: string;
  readonly masked: boolean;
  readonly onNull: string | null;
  readonly onMissing: string | null;
  readonly #label: string;
  readonly #write: WireWriter;
  constructor(key: string, masked: boolean, write: WireWriter, { onNull, onMissing }: WireFieldTexts) {
    this.key = key;
    this.masked = masked;
    this.onNull = onNull;
    this.onMissing = onMissing;
    this.#label = `${JSON.stringify(key)}:`;
    this.#write = write;
  }

  /** `null` for a field whose every row takes the document path: a relation, a resolve field, an app's own primitive. */
  static of(entry: FieldPlanEntry, defaults: DefaultPlan, inside: readonly FieldPlan[] = []): WireField | null {
    const { key, field, kind } = entry;
    //? An integer-like key leads its object whatever order it was declared in.
    if (/^\d/.test(key)) return null;
    if (kind === "masked")
      return field.nullable ? new WireField(key, true, () => null, { onNull: "null", onMissing: "null" }) : null;
    const write = WireField.#writerOf(entry, inside);
    if (!write) return null;
    const onNull = field.nullable ? "null" : null;
    return new WireField(key, false, write, { onNull, onMissing: WireField.#missingText(entry, defaults, write) });
  }

  text(value: unknown): string | null {
    const text = value === undefined ? this.onMissing : value === null ? this.onNull : this.#write(value);
    return text === null ? null : this.#label + text;
  }

  static #writerOf(entry: FieldPlanEntry, inside: readonly FieldPlan[]): WireWriter | null {
    const { field, kind, primitive, isMap, arrDepth, of } = entry;
    if (kind === "scalar") {
      const write = arrDepth > 1 ? null : WireField.#scalarWriterOf(field.modelRef as unknown as ScalarOwner, inside);
      return write && arrDepth ? listWriterOf(write) : write;
    }
    if (kind !== "value") return null;
    if (isMap) {
      const [valueRef, valueDepth] = getNonArrayModel(of);
      if (arrDepth || (valueRef === Date && valueDepth > 1) || !PrimitiveRegistry.has(valueRef as Cls)) return null;
      return valueRef === Date ? dateMapWriterOf(valueDepth ? listWriterOf(writeDate) : writeDate) : writeMap;
    }
    let write = primitiveWriters.get(primitive);
    if (!write || ((primitive as unknown) === Date && arrDepth > 1)) return null;
    for (let depth = 0; depth < arrDepth; depth++) write = listWriterOf(write);
    return write;
  }

  static #scalarWriterOf(scalar: ScalarOwner, inside: readonly FieldPlan[]): WireWriter | null {
    const plan = FieldPlan.of(scalar);
    if (inside.includes(plan)) return null;
    const defaults = defaultPlanOf(scalar[FIELD_META]);
    const fields: WireField[] = [];
    for (const entry of plan.entries) {
      const field = WireField.of(entry, defaults, [...inside, plan]);
      if (!field) return null;
      fields.push(field);
    }
    return (value) => {
      if (!isRecord(value)) return null;
      let text = "{";
      for (let idx = 0; idx < fields.length; idx++) {
        const field = fields[idx];
        const fieldText = field.text(field.masked ? null : value[field.key]);
        if (fieldText === null) return null;
        text += idx ? `,${fieldText}` : fieldText;
      }
      return `${text}}`;
    };
  }

  //? Only a default that reads the same on every call: a thunk, a nested scalar's or an object is the document path's.
  static #missingText({ key, field, primitive }: FieldPlanEntry, defaults: DefaultPlan, write: WireWriter) {
    if (typeof field.default === "function") return null;
    const isList = Array.isArray(field.default) || (field.isArray && defaults.perCall.has(key));
    if (defaults.perCall.has(key) && !isList) return null;
    const value = missingFieldValue(defaults, key);
    if (value === null || value === undefined) return field.nullable ? "null" : null;
    if (Array.isArray(value) && !value.length && field.isArray) return "[]";
    if ((primitive as unknown) === Date || !primitive || (typeof value === "object" && !Array.isArray(value)))
      return null;
    return write(value);
  }
}
