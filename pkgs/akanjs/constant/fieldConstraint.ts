import { type Cls, Float, Int } from "akanjs/base";
import { isEmailShape } from "../common/isEmail";
import type { FieldPreset } from "./fieldInfo";

export interface ConstrainedField {
  modelRef: unknown;
  arrDepth: number;
  min?: number;
  max?: number;
  minlength?: number;
  maxlength?: number;
  type?: FieldPreset;
}

/** @internal */
export interface FieldListSchema {
  minItems?: number;
  maxItems?: number;
}

/** @internal */
export interface FieldValueSchema {
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  format?: string;
}

const isNumeric = (field: ConstrainedField) => (field.modelRef as Cls) === Int || (field.modelRef as Cls) === Float;
const isText = (field: ConstrainedField) => field.modelRef === String;
const isSet = (limit: number | undefined): limit is number => typeof limit === "number";
const outside = (size: number, min: number | undefined, max: number | undefined, unit: string) => {
  if (isSet(min) && size < min) return `at least ${min}${unit}`;
  if (isSet(max) && size > max) return `at most ${max}${unit}`;
  return null;
};

/** @internal */
export const fieldListExpectation = (field: ConstrainedField, list: readonly unknown[]): string | null =>
  outside(list.length, field.minlength, field.maxlength, " items");

export const fieldValueExpectation = (field: ConstrainedField, value: unknown): string | null => {
  if (typeof value === "number") return isNumeric(field) ? outside(value, field.min, field.max, "") : null;
  if (typeof value !== "string" || !isText(field)) return null;
  const length = field.arrDepth ? null : outside(value.length, field.minlength, field.maxlength, " characters");
  return length ?? (field.type === "email" && !isEmailShape(value) ? "an email address" : null);
};

/** @internal */
export const fieldListSchema = (field: ConstrainedField): FieldListSchema => ({
  ...(isSet(field.minlength) ? { minItems: field.minlength } : {}),
  ...(isSet(field.maxlength) ? { maxItems: field.maxlength } : {}),
});

/** @internal */
export const fieldValueSchema = (field: ConstrainedField): FieldValueSchema => {
  if (isNumeric(field))
    return {
      ...(isSet(field.min) ? { minimum: field.min } : {}),
      ...(isSet(field.max) ? { maximum: field.max } : {}),
    };
  if (!isText(field)) return {};
  return {
    ...(!field.arrDepth && isSet(field.minlength) ? { minLength: field.minlength } : {}),
    ...(!field.arrDepth && isSet(field.maxlength) ? { maxLength: field.maxlength } : {}),
    ...(field.type === "email" ? { format: "email" } : {}),
  };
};
