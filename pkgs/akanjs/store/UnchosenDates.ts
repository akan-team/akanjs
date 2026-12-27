import { isRecord } from "akanjs/common";
import { ConstantRegistry, FieldPlan } from "akanjs/constant";
import { isUnsetDate } from "../base/isUnsetDate";
import { isAskedDate } from "./askedDates";

interface UnchosenDate {
  path: string;
  /** The path without the positions in a list. */
  place: string;
  holder: Record<string, unknown>;
  key: string;
  value: unknown;
}
type Spot = Pick<UnchosenDate, "path" | "place">;

/** The required dates of a form that hold what they started with, at any depth of its value objects. */
export class UnchosenDates {
  static readonly #told = new Set<string>();

  static of(model: unknown, form: unknown): UnchosenDate[] {
    return UnchosenDates.#in(model, form).filter(({ value }) => isUnsetDate(value));
  }

  /** Those that hold the form back: a field on screen asks for one, or a value object came without it. */
  static missingIn(refName: string, form: unknown): string[] {
    return UnchosenDates.#in(ConstantRegistry.getDatabase(refName).input, form)
      .filter(({ value }) => !isUnsetDate(value) || isAskedDate(value as object))
      .map(({ path }) => path);
  }

  static tell(refName: string, form: object) {
    for (const { path, place } of UnchosenDates.of(ConstantRegistry.getDatabase(refName).input, form)) {
      const name = `${refName}Form.${place}`;
      if (UnchosenDates.#told.has(name)) continue;
      UnchosenDates.#told.add(name);
      console.warn(
        `${refName}Form.${path} is a required date nobody chose, and no field on screen asks for it: it is saved as 1969-12-31T23:59:59.999Z. A later version keeps such a form back. Give the date a default in ${refName}.constant.ts, show a field for it, or declare it .optional().`,
      );
    }
  }

  static #in(model: unknown, form: unknown): UnchosenDate[] {
    const found: UnchosenDate[] = [];
    UnchosenDates.#collect(model, form, { path: "", place: "" }, found);
    return found;
  }

  static #collect(model: unknown, held: unknown, at: Spot, found: UnchosenDate[]) {
    if (Array.isArray(held)) {
      held.forEach((item, idx) => {
        UnchosenDates.#collect(model, item, { path: `${at.path}.${idx}`, place: at.place }, found);
      });
      return;
    }
    if (!isRecord(held)) return;
    for (const { key, field, kind, isMap, arrDepth } of FieldPlan.find(model)?.entries ?? []) {
      const value = held[key];
      const spot = at.path ? { path: `${at.path}.${key}`, place: `${at.place}.${key}` } : { path: key, place: key };
      if (kind === "scalar") UnchosenDates.#collect(field.modelRef, value, spot, found);
      const isRequiredDate = (field.modelRef as unknown) === Date && !isMap && !arrDepth && !field.nullable;
      if (isRequiredDate && ((value ?? null) === null || isUnsetDate(value)))
        found.push({ ...spot, holder: held, key, value });
    }
  }
}
