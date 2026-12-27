import { dayjs, FIELD_META, getNonArrayModel } from "akanjs/base";
import { Logger, plainFieldsOf } from "akanjs/common";
import { type ConstantModelRef, type FieldObject, FieldPlan, type FieldPlanEntry } from "akanjs/constant";
import { baseDocumentColumns } from "akanjs/document";
import { FieldObjectCache } from "../../../constant/fieldObjectCache";
import { embeddedOf, writtenDate } from "./fieldValues";
import type { DocumentRecord, MutableDocumentRecord } from "./types";
import { invalidField } from "./values";

/** Where a value stands: `place` leaves out what `path` has of its index in a list and its key in a `Map`. */
interface Spot {
  path: string;
  place: string;
}

/** `none` where a required date has no value, or the one of 1969 it then reads as. */
interface Flaw extends Spot {
  kind: "invalid" | "none";
}

/** What a field holds, or one step further in: a `Map`, `arrDepth` levels of lists, or one value. */
interface Held {
  type: ConstantModelRef | typeof Date;
  arrDepth: number;
  isMap: boolean;
}

/** The dates in what a write gives, at any depth: a value that is none is refused by its path. */
export class WrittenDates {
  static readonly #logger = new Logger("WrittenDates");
  static readonly #holders = new FieldObjectCache((fields) =>
    FieldPlan.of({ [FIELD_META]: fields }).entries.flatMap((entry) => {
      const held = entry.kind === "computed" ? null : WrittenDates.#heldBy(entry);
      return held ? [{ entry, held }] : [];
    }),
  );
  readonly #table: string;
  readonly #fields: FieldObject;
  readonly #told = new Set<string>();

  constructor(table: string, fields: FieldObject) {
    this.#table = table;
    this.#fields = fields;
  }

  /** `stored` is the document as its row was read: where that row holds no date, the write goes on without one. */
  settle(doc: MutableDocumentRecord, stored?: DocumentRecord) {
    for (const { entry, held } of WrittenDates.#holders.of(this.#fields)) {
      const { key } = entry;
      const at = { path: key, place: key };
      const value = doc[key];
      if ((value === undefined || value === null) && baseDocumentColumns.has(key)) continue;
      const flaws: Flaw[] = [];
      const written = WrittenDates.#field(value, entry, held, at, flaws);
      if (written !== value) doc[key] = written;
      if (!flaws.length) continue;
      const before: Flaw[] = [];
      if (stored) WrittenDates.#field(stored[key], entry, held, at, before);
      this.#judge(flaws, before);
    }
  }

  /** What an update by query gives at `names`, or for one item of the list there with `isItem`. */
  updated(names: readonly string[], value: unknown, { isItem = false, isStored = true } = {}): unknown {
    let fields = this.#fields;
    const path = names.join(".");
    const steps: string[] = [];
    for (let idx = 0; idx < names.length; idx += 1) {
      const holder = WrittenDates.#holders.of(fields).find(({ entry }) => entry.key === names[idx]);
      if (!holder) return value;
      const { entry } = holder;
      steps.push(entry.key);
      const isKeyed = holder.held.isMap && idx < names.length - 1;
      if (isKeyed) idx += 1;
      const held = isKeyed ? { ...holder.held, isMap: false } : holder.held;
      if (idx < names.length - 1) {
        if (held.type === Date || held.arrDepth) return value;
        fields = (held.type as ConstantModelRef)[FIELD_META];
        continue;
      }
      const at = { path, place: steps.join(".") };
      const flaws: Flaw[] = [];
      const written =
        isKeyed || isItem
          ? WrittenDates.#value(value, isItem ? WrittenDates.#itemOf(held) : held, at, flaws)
          : WrittenDates.#field(value, entry, held, at, flaws);
      if (isStored) this.#judge(flaws);
      return written;
    }
    return value;
  }

  #judge(flaws: Flaw[], before: Flaw[] = []) {
    const countOf = (among: Flaw[], { kind, place }: Flaw) =>
      among.filter((flaw) => flaw.kind === kind && flaw.place === place).length;
    for (const flaw of flaws) {
      if (countOf(flaws, flaw) <= countOf(before, flaw)) continue;
      if (flaw.kind === "invalid") throw invalidField(flaw.path, this.#table);
      this.#tell(flaw);
    }
  }

  #tell({ path, place }: Spot) {
    if (this.#told.has(place)) return;
    this.#told.add(place);
    WrittenDates.#logger.warn(
      `${this.#table}.${path} is a required date, and a write gave none: it reads as 1969-12-31T23:59:59.999Z (-1). A later version refuses such a write. Give the date, or declare the field .optional()`,
    );
  }

  static #heldBy(entry: FieldPlanEntry): Held | null {
    const { isMap, arrDepth, of } = entry;
    if ((entry.primitive as unknown) === Date) return { type: Date, arrDepth, isMap };
    const [item, itemDepth] = isMap ? getNonArrayModel(of as ConstantModelRef) : [null, arrDepth];
    const type = (item as unknown) === Date ? Date : embeddedOf(entry);
    return type && { type, arrDepth: itemDepth, isMap };
  }

  static #itemOf(held: Held): Held {
    return held.isMap ? held : { ...held, arrDepth: Math.max(0, held.arrDepth - 1) };
  }

  static #field(value: unknown, entry: FieldPlanEntry, held: Held, at: Spot, flaws: Flaw[]): unknown {
    const known = flaws.length;
    const written = WrittenDates.#value(value, held, at, flaws);
    const { nullable, default: declared } = entry.field;
    const isRequired = held.type === Date && !held.isMap && !held.arrDepth && !nullable && (declared ?? null) === null;
    if (isRequired && flaws.length === known && (written ?? -1).valueOf() === -1) flaws.push({ ...at, kind: "none" });
    return written;
  }

  static #value(value: unknown, held: Held, at: Spot, flaws: Flaw[]): unknown {
    if (value === undefined || value === null) return value;
    if (Array.isArray(value) && (held.type !== Date || held.isMap || held.arrDepth)) {
      const item = WrittenDates.#itemOf(held);
      const written = value.map((each, idx) =>
        WrittenDates.#value(each, item, { path: `${at.path}.${idx}`, place: at.place }, flaws),
      );
      return written.some((each, idx) => each !== value[idx]) ? written : value;
    }
    if (held.type === Date && !held.isMap) return WrittenDates.#date(value, at, flaws);
    if (typeof value !== "object") return value;
    return held.isMap
      ? WrittenDates.#map(value, { ...held, isMap: false }, at, flaws)
      : WrittenDates.#object(value, held.type as ConstantModelRef, at, flaws);
  }

  static #map(value: object, held: Held, { path, place }: Spot, flaws: Flaw[]): object {
    const entries = value instanceof Map ? [...value.entries()] : Object.entries(value);
    const written = entries.map(([key, each]: [string, unknown]) => {
      return [key, WrittenDates.#value(each, held, { path: `${path}.${key}`, place }, flaws)] as const;
    });
    if (written.every(([, each], idx) => each === entries[idx]?.[1])) return value;
    return value instanceof Map ? new Map(written) : Object.fromEntries(written);
  }

  static #object(value: object, model: ConstantModelRef, { path, place }: Spot, flaws: Flaw[]): object {
    let written: Record<string, unknown> | null = null;
    for (const { entry, held } of WrittenDates.#holders.of(model[FIELD_META])) {
      const { key } = entry;
      const each = (value as Record<string, unknown>)[key];
      const next = WrittenDates.#field(each, entry, held, { path: `${path}.${key}`, place: `${place}.${key}` }, flaws);
      if (next !== each) (written ??= plainFieldsOf(value))[key] = next;
    }
    return written ?? value;
  }

  static #date(value: unknown, at: Spot, flaws: Flaw[]): unknown {
    const date = writtenDate(value);
    if (!date.isValid()) flaws.push({ ...at, kind: "invalid" });
    const isKept = !date.isValid() || typeof value === "number" || value instanceof Date || dayjs.isDayjs(value);
    return isKept ? value : date;
  }
}
