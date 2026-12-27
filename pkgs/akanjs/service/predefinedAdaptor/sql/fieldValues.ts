import { applyFnToArrayObjects, type Dayjs, dayjs, FIELD_META, getNonArrayModel } from "akanjs/base";
import { plainFieldsOf } from "akanjs/common";
import {
  type ConstantModelRef,
  defaultPlanOf,
  FieldPlan,
  type FieldPlanEntry,
  missingFieldValue,
} from "akanjs/constant";
import { decodeDateValue } from "./values";

/** The class of the objects a field embeds, by itself, in a list or under the keys of a Map. */
export const embeddedOf = ({ field, isClass, isRelationRef, isMap, of }: FieldPlanEntry): ConstantModelRef | null => {
  if (isClass) return isRelationRef ? null : field.modelRef;
  if (!isMap) return null;
  const [held] = getNonArrayModel(of as ConstantModelRef);
  return held.modelType === "scalar" ? held : null;
};

const decodeNestedValue = (value: unknown, embedded: ConstantModelRef | null): unknown => {
  if (!embedded || !value || typeof value !== "object") return value;
  const source = value as Record<string, unknown>;
  const defaults = defaultPlanOf(embedded[FIELD_META]);
  const result: Record<string, unknown> = {};
  for (const nestedEntry of FieldPlan.of(embedded).entries) {
    const nested = source[nestedEntry.key];
    const isMissing = nested === undefined || (nested === null && !nestedEntry.field.nullable);
    result[nestedEntry.key] = isMissing
      ? missingFieldValue(defaults, nestedEntry.key)
      : decodeFieldValue(nested, nestedEntry);
  }
  for (const [key, nested] of Object.entries(source)) {
    if (!(key in result)) result[key] = nested;
  }
  return result;
};

export const decodeFieldValue = (value: unknown, entry: FieldPlanEntry): unknown => {
  if (value === undefined || value === null) return value;
  if (entry.isMap) {
    const entries = value instanceof Map ? [...value.entries()] : Object.entries(value as Record<string, unknown>);
    const embedded = embeddedOf(entry);
    const isDate = getNonArrayModel(entry.of)[0] === Date;
    const decode = isDate ? decodeDateValue : (item: unknown) => decodeNestedValue(item, embedded);
    return new Map(entries.map(([key, item]) => [key, applyFnToArrayObjects(item, decode)]));
  }
  if ((entry.primitive as unknown) === Date) {
    if (Array.isArray(value)) return value.map((item) => (item === null ? item : decodeDateValue(item)));
    return decodeDateValue(value);
  }
  const embedded = embeddedOf(entry);
  if (Array.isArray(value)) return value.map((item) => decodeNestedValue(item, embedded));
  return decodeNestedValue(value, embedded);
};

const invalidDate = dayjs(Number.NaN);
/** The date a write means by `value`, an invalid one where it means none. */
export const writtenDate = (value: unknown): Dayjs => {
  if (dayjs.isDayjs(value)) return value;
  const isDate = typeof value === "string" || typeof value === "number";
  if (!isDate && (!value || typeof value !== "object" || Array.isArray(value))) return invalidDate;
  try {
    return dayjs(value as never);
  } catch {
    return invalidDate;
  }
};

const fillScalarDefaults = (value: unknown, embedded: ConstantModelRef): unknown => {
  if (!value || typeof value !== "object") return value;
  const defaults = defaultPlanOf(embedded[FIELD_META]);
  const result = plainFieldsOf(value);
  for (const nestedEntry of FieldPlan.of(embedded).entries) {
    const { key } = nestedEntry;
    if (result[key] === undefined) result[key] = missingFieldValue(defaults, key);
    else result[key] = normalizeWriteValue(result[key], nestedEntry);
  }
  return result;
};

export const normalizeWriteValue = (value: unknown, entry: FieldPlanEntry): unknown => {
  if (value === undefined || value === null) return value;
  if ((entry.primitive as unknown) === Date) {
    if (Array.isArray(value) && entry.arrDepth)
      return value.map((item) => (item === null || item === undefined ? item : writtenDate(item)));
    return writtenDate(value);
  }
  const embedded = embeddedOf(entry);
  if (!embedded) return value;
  const fill = (item: unknown) => applyFnToArrayObjects(item, (each) => fillScalarDefaults(each, embedded));
  if (!entry.isMap) return fill(value);
  const entries = value instanceof Map ? [...value.entries()] : Object.entries(value as Record<string, unknown>);
  return new Map(entries.map(([key, item]) => [key, fill(item)]));
};
