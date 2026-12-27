import { DEFAULT_VALUE, FIELD_META, type PrimitiveScalar } from "akanjs/base";
import type { ConstantField, FieldObject } from "./fieldInfo";
import { FieldObjectCache } from "./fieldObjectCache";
import type { DefaultOf } from "./types";

/** @internal */
export interface DefaultPlan {
  /** Fields whose default is a value that can be shared: a primitive, `null`, or an instance such as a `Dayjs`. */
  shared: Record<string, unknown>;
  /** Fields produced per call: a thunk, an array, an embedded value, or a primitive's structured default. */
  perCall: Map<string, (thunkArg?: unknown) => unknown>;
}

/** @internal */
export interface MissingFieldRule {
  masksSecrets: boolean;
  copiesThunkArrays: boolean;
  declaredOnly: boolean;
  nullsUndefinedPrimitive: boolean;
}

/** @internal */
export const missingFieldRules = {
  form: { masksSecrets: true, copiesThunkArrays: false, declaredOnly: false, nullsUndefinedPrimitive: false },
  read: { masksSecrets: false, copiesThunkArrays: true, declaredOnly: false, nullsUndefinedPrimitive: true },
  write: { masksSecrets: false, copiesThunkArrays: true, declaredOnly: true, nullsUndefinedPrimitive: true },
} as const satisfies Record<string, MissingFieldRule>;
/** @internal */
export type MissingFieldUse = keyof typeof missingFieldRules;

/** A thunk default runs per call and an array or embedded default is fresh, so no two results share one. */
export const getDefault = <T>(fieldObj: FieldObject): DefaultOf<T> => {
  const plan = defaultPlanOf(fieldObj);
  const result: Record<string, unknown> = { ...plan.shared };
  for (const [key, make] of plan.perCall) result[key] = make();
  return result as DefaultOf<T>;
};

/** @internal Read per field by `HydrationPlan`, so a present value skips its default thunk. */
export const defaultPlanOf = (fieldObj: FieldObject, use: MissingFieldUse = "form"): DefaultPlan =>
  plans[use].of(fieldObj);

/** @internal */
export const hasMissingFieldValue = (plan: DefaultPlan, key: string) =>
  plan.perCall.has(key) || Object.hasOwn(plan.shared, key);

/** @internal */
/** Those a row must hold: not nullable, with no default of their own or of the scalar they embed. */
export const requiredFieldsOf = (fieldObj: FieldObject) => {
  const plan = defaultPlanOf(fieldObj, "write");
  return Object.entries(fieldObj)
    .filter(
      ([key, field]) =>
        !field.nullable && !field.isMap && field.fieldType !== "resolve" && !hasMissingFieldValue(plan, key),
    )
    .map(([key]) => key);
};

/** @internal */
export const missingFieldValue = (plan: DefaultPlan, key: string, thunkArg?: unknown): unknown => {
  const make = plan.perCall.get(key);
  return make ? make(thunkArg) : plan.shared[key];
};

/** @internal Fields whose default a function works out: their own, or one inside the value they embed. */
export const workedOutFieldsOf = (fieldObj: FieldObject, inside: readonly FieldObject[] = []): string[] => {
  if (inside.includes(fieldObj)) return [];
  const { perCall } = defaultPlanOf(fieldObj);
  return Object.entries(fieldObj)
    .filter(([key, field]) => {
      if (!perCall.has(key)) return false;
      if (typeof field.default === "function") return true;
      const embedsNone = !field.isClass || !field.isScalar || (field.isArray && !hasItems(field.default));
      return !embedsNone && workedOutFieldsOf(field.modelRef[FIELD_META], [...inside, fieldObj]).length > 0;
    })
    .map(([key]) => key);
};

const hasItems = (value: unknown) => Array.isArray(value) && value.length > 0;

const copiedArray = (value: unknown) => (Array.isArray(value) ? [...(value as unknown[])] : value);

const planField = (plan: DefaultPlan, key: string, field: ConstantField, rule: MissingFieldRule) => {
  const { shared, perCall } = plan;
  if (rule.masksSecrets && (field.fieldType === "hidden" || field.fieldType === "secret")) shared[key] = null;
  else if (field.default !== undefined && field.default !== null) {
    if (typeof field.default === "function") {
      const thunk = field.default as (thunkArg?: unknown) => unknown;
      perCall.set(key, rule.copiesThunkArrays ? (thunkArg) => copiedArray(thunk(thunkArg)) : thunk);
    }
    // A literal default is the field's own object, so a shared reference would let one object's change reach the rest.
    else if (isStructured(field.default) || isConstantInstance(field.default)) {
      const literal: unknown = field.default;
      perCall.set(key, () => copiedLiteral(literal));
    } else shared[key] = field.default as object;
  } else if (field.isArray) perCall.set(key, () => []);
  else if (field.nullable) {
    if (!rule.declaredOnly) shared[key] = null;
  } else if (field.isClass && field.isScalar) perCall.set(key, () => getDefault(field.modelRef[FIELD_META]));
  else if (rule.declaredOnly) return;
  else if (field.isClass) shared[key] = null;
  else {
    const primitiveDefault = (field.modelRef as unknown as typeof PrimitiveScalar)[DEFAULT_VALUE];
    if (isStructured(primitiveDefault)) perCall.set(key, () => structuredClone(primitiveDefault));
    else shared[key] = rule.nullsUndefinedPrimitive ? (primitiveDefault ?? null) : primitiveDefault;
  }
};

const planBuilderOf = (rule: MissingFieldRule) => (fieldObj: FieldObject) => {
  const plan: DefaultPlan = { shared: {}, perCall: new Map() };
  for (const [key, field] of Object.entries(fieldObj)) planField(plan, key, field, rule);
  return plan;
};

const isStructured = (value: unknown): value is object =>
  typeof value === "object" &&
  value !== null &&
  (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

const isConstantInstance = (value: unknown): value is object & { constructor: new (obj: object) => object } =>
  typeof value === "object" && value !== null && FIELD_META in value.constructor;

const copiedLiteral = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(copiedLiteral);
  if (isStructured(value))
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copiedLiteral(item)]));
  return isConstantInstance(value) ? new value.constructor(value) : value;
};

const plans = {
  form: new FieldObjectCache(planBuilderOf(missingFieldRules.form)),
  read: new FieldObjectCache(planBuilderOf(missingFieldRules.read)),
  write: new FieldObjectCache(planBuilderOf(missingFieldRules.write)),
} satisfies Record<MissingFieldUse, FieldObjectCache<DefaultPlan>>;

/** @internal Copies a plain object or array; an instance (`Dayjs`, `Uint8Array`) is returned as is, keeping its prototype. */
export const freshPrimitiveValue = <T>(value: T): T => (isStructured(value) ? structuredClone(value) : value);
