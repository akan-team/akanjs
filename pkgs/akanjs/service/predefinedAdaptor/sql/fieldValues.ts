import { applyFnToArrayObjects, dayjs, FIELD_META, getNonArrayModel } from "akanjs/base";
import { defaultPlanOf, FieldPlan, type FieldPlanEntry, missingFieldValue } from "akanjs/constant";
import { decodeDateValue } from "./values";

const embeddedPlanOf = ({ field, isClass, isRelationRef }: FieldPlanEntry): FieldPlan | null =>
  isClass && !isRelationRef ? FieldPlan.of(field.modelRef) : null;

const decodeMapValue = (value: unknown, of: unknown) => {
  if (value === undefined || value === null) return value;
  if (getNonArrayModel(of)[0] === Date) return applyFnToArrayObjects(value, decodeDateValue);
  return value;
};

const decodeNestedValue = (value: unknown, entry: FieldPlanEntry): unknown => {
  if (!value || typeof value !== "object") return value;
  const plan = embeddedPlanOf(entry);
  if (!plan) return value;
  const source = value as Record<string, unknown>;
  const defaults = defaultPlanOf(entry.field.modelRef[FIELD_META]);
  const result: Record<string, unknown> = {};
  for (const nestedEntry of plan.entries) {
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
    return new Map(entries.map(([key, item]) => [key, decodeMapValue(item, entry.of)]));
  }
  if ((entry.primitive as unknown) === Date) {
    if (Array.isArray(value)) return value.map((item) => (item === null ? item : decodeDateValue(item)));
    return decodeDateValue(value);
  }
  if (Array.isArray(value)) return value.map((item) => decodeNestedValue(item, entry));
  return decodeNestedValue(value, entry);
};

const fillScalarDefaults = (value: unknown, entry: FieldPlanEntry): unknown => {
  if (!value || typeof value !== "object") return value;
  const plan = embeddedPlanOf(entry);
  if (!plan) return value;
  const defaults = defaultPlanOf(entry.field.modelRef[FIELD_META]);
  const result = { ...(value as Record<string, unknown>) };
  for (const nestedEntry of plan.entries) {
    const { key } = nestedEntry;
    if (result[key] === undefined) result[key] = missingFieldValue(defaults, key);
    else result[key] = normalizeWriteValue(result[key], nestedEntry);
  }
  return result;
};

export const normalizeWriteValue = (value: unknown, entry: FieldPlanEntry): unknown => {
  if (value === undefined || value === null) return value;
  if ((entry.primitive as unknown) === Date) {
    if (Array.isArray(value))
      return value.map((item) => (item === null || item === undefined ? item : dayjs(item as never)));
    return dayjs(value as never);
  }
  if (!embeddedPlanOf(entry)) return value;
  if (Array.isArray(value)) return value.map((item) => fillScalarDefaults(item, entry));
  return fillScalarDefaults(value, entry);
};
