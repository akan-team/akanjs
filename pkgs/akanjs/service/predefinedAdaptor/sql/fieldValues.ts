import { dayjs, FIELD_META } from "akanjs/base";
import { defaultPlanOf, type FieldObject, type FieldProps, missingFieldValue } from "akanjs/constant";
import { decodeDateValue } from "./values";

const scalarFieldsOf = (props: FieldProps): FieldObject | undefined =>
  props.isClass && props.isScalar ? props.modelRef[FIELD_META] : undefined;

const decodeMapValue = (value: unknown, props: FieldProps) => {
  if (value === undefined || value === null) return value;
  if (props.of === Date) return decodeDateValue(value);
  return value;
};

const decodeNestedValue = (value: unknown, props: FieldProps): unknown => {
  if (!value || typeof value !== "object") return value;
  const scalarFields = scalarFieldsOf(props);
  if (!scalarFields) return value;
  const source = value as Record<string, unknown>;
  const defaults = defaultPlanOf(scalarFields);
  const result: Record<string, unknown> = {};
  for (const [key, fieldMeta] of Object.entries(scalarFields)) {
    const nested = source[key];
    result[key] =
      nested === undefined ? missingFieldValue(defaults, key) : decodeFieldValue(nested, fieldMeta.getProps());
  }
  for (const [key, nested] of Object.entries(source)) {
    if (!(key in result)) result[key] = nested;
  }
  return result;
};

export const decodeFieldValue = (value: unknown, props: FieldProps): unknown => {
  if (value === undefined || value === null) return value;
  if (props.isMap) {
    const entries = value instanceof Map ? [...value.entries()] : Object.entries(value as Record<string, unknown>);
    return new Map(entries.map(([key, item]) => [key, decodeMapValue(item, props)]));
  }
  if (props.modelRef === Date) {
    if (Array.isArray(value)) return value.map((item) => (item === null ? item : decodeDateValue(item)));
    return decodeDateValue(value);
  }
  if (Array.isArray(value)) return value.map((item) => decodeNestedValue(item, props));
  return decodeNestedValue(value, props);
};

const fillScalarDefaults = (value: unknown, props: FieldProps): unknown => {
  if (!value || typeof value !== "object") return value;
  const scalarFields = scalarFieldsOf(props);
  if (!scalarFields) return value;
  const defaults = defaultPlanOf(scalarFields);
  const result = { ...(value as Record<string, unknown>) };
  for (const [key, fieldMeta] of Object.entries(scalarFields)) {
    if (result[key] === undefined) result[key] = missingFieldValue(defaults, key);
    else result[key] = normalizeWriteValue(result[key], fieldMeta.getProps());
  }
  return result;
};

export const normalizeWriteValue = (value: unknown, props: FieldProps): unknown => {
  if (value === undefined || value === null) return value;
  if (props.modelRef === Date) {
    if (Array.isArray(value))
      return value.map((item) => (item === null || item === undefined ? item : dayjs(item as never)));
    return dayjs(value as never);
  }
  if (!props.isClass || !props.isScalar) return value;
  if (Array.isArray(value)) return value.map((item) => fillScalarDefaults(item, props));
  return fillScalarDefaults(value, props);
};
