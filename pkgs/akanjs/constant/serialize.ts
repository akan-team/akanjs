import {
  Any,
  applyFnToArrayObjects,
  type Cls,
  type Dayjs,
  dayjs,
  type EnumInstance,
  FIELD_META,
  getNonArrayModel,
  ID,
  PrimitiveRegistry,
  type PrimitiveScalar,
  type PrimitiveValue,
} from "akanjs/base";
import { isRecord } from "akanjs/common";
import { ConstantDeclarationError } from "./constantDeclarationError";
import { ConstantValueError } from "./constantValueError";
import { withSharedInstances } from "./crystalize";
import { FieldPlan, type FieldPlanEntry } from "./fieldPlan";
import { defaultPlanOf, hasMissingFieldValue, missingFieldValue } from "./getDefault";
import { jsonValueOf, mapEntriesOf } from "./mapEntries";
import { ModelRefNames } from "./modelRefNames";
import { refusedIn } from "./refusedField";
import type { ConstantCls, ConstantModelRef } from "./via";

export type Serialized<O> = O extends (infer V)[]
  ? Serialized<V>[]
  : O extends Dayjs
    ? Date
    : O extends Map<infer K, infer V>
      ? { [key in K & string]: Serialized<V> }
      : O extends object
        ? { [K in keyof O]: Serialized<O[K]> }
        : O;

const serializeMapItem = (item: unknown) =>
  isRecord(item) && !dayjs.isDayjs(item) && !(item instanceof Date) ? jsonValueOf(item) : item;
//? An input's "" means "not given", but an answer's is the stored value, and a `default: ""` field is nullable too.
const keepsBlank = (primitive: unknown, value: unknown, serializeType: "input" | "object") =>
  serializeType === "object" && value === "" && primitive === String;
const optionalSerialize = { optional: true } as const;
const requiredSerialize = { optional: false } as const;
const serializeInput = <Input = unknown>(
  value: Input | Input[],
  inputRef: ConstantModelRef<Input> | PrimitiveScalar,
  arrDepth: number,
  serializeType: "input" | "object" = "object",
  optional = false,
): Input | Input[] => {
  if (arrDepth && Array.isArray(value))
    return value.map((v) => serializeInput(v, inputRef, arrDepth - 1, serializeType) as Input) as unknown as Input[];
  else if ((inputRef as MapConstructor).prototype === Map.prototype) {
    return Object.fromEntries(
      mapEntriesOf(value).map(([key, val]) => [key, applyFnToArrayObjects(val, serializeMapItem)]),
    ) as unknown as Input;
  } else if (PrimitiveRegistry.has(inputRef as Cls)) {
    if (keepsBlank(inputRef, value, serializeType)) return value;
    return (inputRef as typeof PrimitiveScalar)._serialize(
      value as never,
      optional ? optionalSerialize : requiredSerialize,
    ) as Input;
  } else {
    const { entries } = FieldPlan.of(inputRef as ConstantCls);
    return serializeFields(entries, value as Record<string, unknown> | null | undefined, serializeType) as Input;
  }
};

const serializeField = (
  { field, isRelationRef, primitive, serializeOption }: FieldPlanEntry,
  value: unknown,
  serializeType: "input" | "object",
) =>
  primitive && !field.arrDepth
    ? serializePrimitive(primitive, value, serializeOption, serializeType)
    : serializeType === "input" && isRelationRef
      ? serialize(ID, field.arrDepth, getRelationId(value), serializeType, serializeOption)
      : serialize(field.modelRef, field.arrDepth, value, serializeType, serializeOption);

const serializeFields = (
  entries: readonly FieldPlanEntry[],
  value: Record<string, unknown> | null | undefined,
  serializeType: "input" | "object",
) => {
  const serialized: { [k: string]: unknown } = {};
  let at = "";
  try {
    for (const entry of entries) {
      at = entry.key;
      serialized[at] = serializeField(entry, value?.[at], serializeType);
    }
  } catch (error) {
    throw refusedIn(error, at);
  }
  return serialized;
};

/** @internal `serialize` for an input that carries some of its model's fields: one it lacks is left out, not sent as `null`. */
export const serializeCarried = (inputRef: ConstantCls, value: Record<string, unknown>) =>
  serializeFields(
    FieldPlan.of(inputRef).entries.filter(({ key }) => value[key] !== undefined),
    value,
    "input",
  );

/** @internal `serialize` for an answer that carries only these of its model's fields. */
export const serializeKeys = (modelRef: ConstantCls, value: Record<string, unknown>, keys: readonly string[]) =>
  serializeFields(
    FieldPlan.of(modelRef).entries.filter(({ key }) => keys.includes(key)),
    value,
    "object",
  );

const getRelationId = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map((item) => getRelationId(item));
  if (value && typeof value === "object" && "id" in value) return (value as { id: unknown }).id;
  return value;
};

export const serialize = (
  argRef: ConstantModelRef | PrimitiveScalar,
  arrDepth: number,
  value: unknown,
  serializeType: "input" | "object" = "object",
  { nullable = false, key }: { nullable?: boolean; key?: string },
) => {
  if (nullable && (value === null || value === undefined)) return null;
  else if (!nullable && (value === null || value === undefined) && argRef !== Any) throw missingValueError(argRef, key);
  return serializeInput(value, argRef, arrDepth, serializeType, nullable) as object[];
};

// `serialize` for a non-array primitive field, without the array, Map and model branches it cannot take.
const serializePrimitive = (
  primitive: typeof PrimitiveScalar,
  value: unknown,
  { nullable, key }: { nullable: boolean; key: string },
  serializeType: "input" | "object",
) => {
  if (value === null || value === undefined) {
    if (nullable) return null;
    if ((primitive as unknown) !== Any) throw missingValueError(primitive, key);
  }
  if (keepsBlank(primitive, value, serializeType)) return value;
  return primitive._serialize(value as never, nullable ? optionalSerialize : requiredSerialize);
};
//? A template literal writes a class out as its whole source.
const typeNameOf = (ref: unknown): string => {
  if (Array.isArray(ref)) return `[${typeNameOf(ref[0])}]`;
  const cls = ref as Cls;
  return PrimitiveRegistry.has(cls) || ModelRefNames.has(cls) ? ModelRefNames.getModelName(cls) : cls.name;
};
const missingValueError = (argRef: unknown, key?: string) =>
  new ConstantValueError("missingValue", `Missing value${key ? ` for "${key}"` : ""} (${typeNameOf(argRef)})`);

const getDeserializeFn = (inputRef: ConstantModelRef | PrimitiveScalar) =>
  PrimitiveRegistry.has(inputRef as Cls)
    ? (value: unknown) => (inputRef as unknown as typeof PrimitiveScalar)._parse(value as never)
    : (value: unknown) => value as object;
const deserializeMap = (value: unknown, of: unknown, isKept: boolean) => {
  if (!of) return value;
  const [valueRef] = getNonArrayModel(of as ConstantModelRef);
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, val]) => [
      key,
      applyFnToArrayObjects(val, (v: never) => deserializeInput(v, valueRef, 0, undefined, isKept)),
    ]),
  );
};

/** As a stored document reads the same gap, except that a required field nothing declares a value for is refused. */
const keptGapValue = (ref: ConstantCls, { key, field }: FieldPlanEntry, kept: Record<string, unknown>) => {
  const declared = defaultPlanOf(ref[FIELD_META], "write");
  if (!field.nullable && !hasMissingFieldValue(declared, key)) throw missingValueError(field.modelRef, key);
  return missingFieldValue(declared, key, kept) ?? null;
};

const deserializeField = (
  ref: ConstantCls,
  entry: FieldPlanEntry,
  source: Record<string, unknown>,
  isKept: boolean,
): unknown => {
  const { key, field, isMap, of, arrDepth } = entry;
  const { nullable } = field;
  const value = source[key];
  if (isKept && (value === undefined || (value === null && !nullable))) return keptGapValue(ref, entry, source);
  if (!isMap) return deserialize(field.modelRef, arrDepth, value, { key, nullable, enum: field.enum, isKept });
  if (value !== null && value !== undefined) return deserializeMap(value, of, isKept);
  if (nullable) return null;
  throw missingValueError(field.modelRef, key);
};

const deserializeInput = <Input = unknown>(
  value: Input | Input[],
  inputRef: ConstantModelRef<Input> | PrimitiveScalar,
  arrDepth: number,
  convertFn: (value: unknown) => unknown = (value: unknown) => value,
  isKept = false,
): Input | Input[] => {
  if (arrDepth && Array.isArray(value))
    return value.map(
      (v) => deserializeInput(v, inputRef, arrDepth - 1, convertFn, isKept) as Input,
    ) as unknown as Input[];
  if ((inputRef as ConstantCls).prototype === Map.prototype) {
    const deserializeFn = getDeserializeFn(inputRef);
    const entries = value instanceof Map ? [...value.entries()] : Object.entries(value as Record<string, unknown>);
    return convertFn(
      Object.fromEntries(entries.map(([key, val]) => [key, applyFnToArrayObjects(val, deserializeFn)])),
    ) as Input;
  }
  if (PrimitiveRegistry.has(inputRef as Cls)) return convertFn(getDeserializeFn(inputRef)(value)) as Input;
  if ((inputRef as ConstantCls).modelType !== "scalar") return convertFn(value) as Input;
  return convertFn(
    Object.fromEntries(
      FieldPlan.of(inputRef as ConstantCls).entries.map((entry) => [
        entry.key,
        deserializeField(inputRef as ConstantCls, entry, value as Record<string, unknown>, isKept),
      ]),
    ),
  ) as Input;
};

interface DeserializeOption {
  key?: string;
  nullable?: boolean;
  convertFn?: (value: unknown) => unknown;
  enum?: EnumInstance;
  /** @internal For what this app stored itself, maybe before a field was added: one it lacks reads as its default. */
  isKept?: boolean;
}

// An `enumOf` erases to its `type` in every `argRef` and `modelRef`, so the parser accepts any string the schema
// said could not exist; the enum handed alongside is the only thing left that can refuse the value.
const assertEnumValue = (enumRef: EnumInstance, value: unknown, key?: string): void => {
  if (Array.isArray(value)) {
    for (const item of value) assertEnumValue(enumRef, item, key);
    return;
  }
  if (value === null || value === undefined || enumRef.has(value as never)) return;
  throw new ConstantValueError(
    "invalidValue",
    `Invalid Enum Value in ${key}: ${String(value)} is not one of ${enumRef.values.join(", ")}`,
  );
};

export const deserialize = (
  argRef: ConstantModelRef | PrimitiveScalar,
  arrDepth: number,
  value: unknown,
  { key, nullable = false, convertFn, enum: enumRef, isKept }: DeserializeOption,
) => {
  if (nullable && (value === null || value === undefined)) return null;
  else if (!nullable && (value === null || value === undefined) && argRef !== Any) throw missingValueError(argRef, key);
  // One response is one pass, so a relation repeated across its rows is built once. Nested `deserialize` calls
  // join the pass their caller opened rather than starting one of their own.
  const result = withSharedInstances(() => deserializeInput(value, argRef, arrDepth, convertFn, isKept)) as object[];
  if (enumRef) assertEnumValue(enumRef, result, key);
  return result;
};

/** @internal */
export const serializeValue = <Value>(
  modelRef: Cls | Cls[],
  value: Value,
  nullable: boolean = false,
  of?: Cls | Cls[],
): Value => {
  if (Array.isArray(value) && Array.isArray(modelRef)) {
    const singleModelRef = modelRef.at(0);
    if (!singleModelRef) throw new ConstantValueError("unserializableValue", "No model ref found");
    return value.map((v: object) => serializeValue(singleModelRef as Cls, v)) as unknown as Value;
  } else if (modelRef === Map && value instanceof Map) {
    if (!of) throw new ConstantDeclarationError("mapWithoutOf", "A Map needs its value type (of) to serialize");
    return Object.fromEntries(
      [...value.entries()].map(([key, entry]: [string, unknown]) => [key, serializeValue(of, entry)]),
    ) as unknown as Value;
  } else if (PrimitiveRegistry.has(modelRef as Cls)) {
    return (modelRef as typeof PrimitiveScalar)._serialize(value as PrimitiveValue) as unknown as Value;
  } else if (ModelRefNames.has(modelRef as Cls)) {
    return serialize(modelRef as ConstantCls, 0, value, "object", { nullable }) as unknown as Value;
  } else throw new ConstantValueError("unserializableValue", `No serialize function for ${typeNameOf(modelRef)}`);
};

/** @internal */
export const deserializeValue = <Value>(
  modelRef: Cls | Cls[],
  value: Value,
  nullable: boolean = false,
  of?: Cls | Cls[],
  isKept: boolean = false,
): Value => {
  if (Array.isArray(value) && Array.isArray(modelRef)) {
    const singleModelRef = modelRef.at(0);
    if (!singleModelRef) throw new ConstantValueError("unserializableValue", "No model ref found");
    return value.map((v: object) =>
      deserializeValue(singleModelRef as Cls, v, false, undefined, isKept),
    ) as unknown as Value;
  } else if (modelRef === Map && value !== null && typeof value === "object") {
    if (!of) throw new ConstantDeclarationError("mapWithoutOf", "A Map needs its value type (of) to deserialize");
    const entries: [string, unknown][] = value instanceof Map ? [...value.entries()] : Object.entries(value);
    return new Map(
      entries.map(([key, entry]) => [key, deserializeValue(of, entry, false, undefined, isKept)]),
    ) as unknown as Value;
  } else if (PrimitiveRegistry.has(modelRef as Cls)) {
    return (modelRef as typeof PrimitiveScalar)._parse(value as PrimitiveValue) as unknown as Value;
  } else if (ModelRefNames.has(modelRef as Cls)) {
    return deserialize(modelRef as ConstantCls, 0, value, { nullable, isKept }) as unknown as Value;
  } else throw new ConstantValueError("unserializableValue", `No deserialize function for ${typeNameOf(modelRef)}`);
};

/** @internal `deserializeValue` for what this app stored itself, maybe before a field was added. */
export const deserializeKept = <Value>(modelRef: Cls | Cls[], value: Value, nullable: boolean = false): Value =>
  deserializeValue(modelRef, value, nullable, undefined, true);
