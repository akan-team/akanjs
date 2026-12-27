import type { DrawnField, DrawnFields, Plain, PlainObject } from "./drawnCase.fixture";
import { DrawnPaths } from "./DrawnPaths.fixture";

export interface ReferenceRow {
  id: string;
  createdAt: number;
  updatedAt: number;
  removedAt: number | null;
  doc: PlainObject;
}

export const isObject = (value: Plain | undefined): value is PlainObject =>
  !!value && typeof value === "object" && !Array.isArray(value);

const standIns = {
  String: "",
  Int: 0,
  Float: 0,
  Boolean: false,
  Date: -1,
  ID: "",
  Enum: "",
  Relation: null,
  Object: null,
};

/** How stored values are found, told apart and put in order, in as few words as the docs use. */
export class ReferenceValues {
  static readonly columns = new Set(["id", "createdAt", "updatedAt", "removedAt"]);

  /** `undefined` where the key is not there at all, which `q.missing` alone tells from a stored null. */
  static at(row: ReferenceRow, path: string, fields: DrawnFields): Plain | undefined {
    if (ReferenceValues.columns.has(path)) return row[path as "id"] ?? undefined;
    let value: Plain | undefined = row.doc;
    for (const key of DrawnPaths.keysOf(path, fields)) {
      if (Array.isArray(value)) value = /^\d+$/.test(key) ? value[Number(key)] : undefined;
      else value = isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined;
    }
    return value;
  }

  /** An object is the same with the same keys and values, whatever their order. */
  static isSame(one: Plain | undefined, other: Plain | undefined): boolean {
    if (Array.isArray(one) && Array.isArray(other))
      return one.length === other.length && one.every((item, idx) => ReferenceValues.isSame(item, other[idx]));
    if (isObject(one) && isObject(other)) {
      const keys = Object.keys(one);
      return (
        keys.length === Object.keys(other).length &&
        keys.every((key) => Object.hasOwn(other, key) && ReferenceValues.isSame(one[key], other[key]))
      );
    }
    return one === other;
  }

  /** Texts go by code point, `false` before `true`, and what is not there before all. */
  static compare(one: Plain | undefined, other: Plain | undefined): number {
    const [isOne, isOther] = [one ?? null, other ?? null].map((value) => value !== null);
    if (!isOne || !isOther) return Number(isOne) - Number(isOther);
    if (typeof one !== "string" || typeof other !== "string") return Math.sign(Number(one) - Number(other));
    const [points, others] = [one, other].map((text) => [...text].map((char) => char.codePointAt(0) ?? 0));
    const at = points.findIndex((point, idx) => point !== others[idx]);
    return at < 0
      ? Math.sign(points.length - others.length)
      : at < others.length
        ? Math.sign(points[at] - others[at])
        : 1;
  }

  /** What a document reads where its row holds `value`; a required field without one answers a stand-in. */
  static read(value: Plain | undefined, field: DrawnField): Plain {
    if (value === null && !ReferenceValues.mayBeNull(field)) return ReferenceValues.read(undefined, field);
    if (value === undefined) return ReferenceValues.#whole(ReferenceValues.#given(field), field, ReferenceValues.read);
    return ReferenceValues.#whole(value, field, ReferenceValues.read);
  }

  /** What a row holds of a value it is given: an object in it is completed, and a null in that object stays one. */
  static written(value: Plain | undefined, field: DrawnField): Plain {
    return ReferenceValues.#whole(
      value ?? (value === null ? null : ReferenceValues.#given(field)),
      field,
      ReferenceValues.written,
    );
  }

  static mayBeNull({ optional, secret, default: declared }: DrawnField) {
    return !!optional || !!secret || declared === "";
  }

  /** What a field without a value answers: its default, an empty list, null where it may be, or else a stand-in. */
  static #given(field: DrawnField): Plain {
    if (field.default !== undefined) return field.default;
    if (field.many === "list") return [];
    if (ReferenceValues.mayBeNull(field)) return null;
    return field.many || field.fields ? {} : standIns[field.kind];
  }

  static #whole(value: Plain, field: DrawnField, each: typeof ReferenceValues.read): Plain {
    const one = (item: Plain): Plain => {
      if (!field.fields || !isObject(item)) return item;
      return Object.fromEntries(Object.entries(field.fields).map(([key, inner]) => [key, each(item[key], inner)]));
    };
    if (field.many === "list" && Array.isArray(value)) return value.map(one);
    if (field.many !== "map" || !isObject(value)) return one(value);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, one(item)]));
  }

  /** `value` with the date for each text that names one, and `refuse` told where something else stands for a date. */
  static withDates(value: Plain, field: DrawnField | undefined, path: string, refuse: (path: string) => never): Plain {
    if (!field || value === null) return value;
    const inside = (item: Plain, each: DrawnField | undefined, name: string | number) =>
      ReferenceValues.withDates(item, each, `${path}.${name}`, refuse);
    const single = { ...field, many: undefined };
    if (Array.isArray(value)) return value.map((item, idx) => inside(item, single, idx));
    if (isObject(value) && (field.many === "map" || field.fields)) {
      const fieldOf = (key: string) => (field.many === "map" ? single : field.fields?.[key]);
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, inside(item, fieldOf(key), key)]));
    }
    if (field.kind !== "Date" || typeof value === "number") return value;
    const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
    return Number.isNaN(at) ? refuse(path) : at;
  }

  /** `value` with each date in it as `dateOf` writes one: a document and an answer tell it apart from a number. */
  static dated(value: Plain, field: DrawnField, dateOf: (at: number) => Plain): Plain {
    const { many, kind, fields } = field;
    const each = many ? { ...field, many: undefined } : field;
    if (many === "list" && Array.isArray(value)) return value.map((item) => ReferenceValues.dated(item, each, dateOf));
    const inside = many === "map" ? () => each : (key: string) => fields?.[key];
    if (many === "map" || kind === "Object") {
      if (!isObject(value)) return value;
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => {
          const held = inside(key);
          return [key, held ? ReferenceValues.dated(item, held, dateOf) : item];
        }),
      );
    }
    return kind === "Date" && value !== null ? dateOf(Number(value)) : value;
  }
}
