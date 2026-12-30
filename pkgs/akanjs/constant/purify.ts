import {
  Any,
  applyFnToArrayObjects,
  type Cls,
  type Dayjs,
  dayjs,
  getNonArrayModel,
  type GetStateObject,
  ID,
  PrimitiveRegistry,
  type PrimitiveScalar,
} from "akanjs/base";
import { isRecord, Logger } from "akanjs/common";
import { ConstantRegistry } from "./constantRegistry";
import { ConstantValueError } from "./constantValueError";
import { fieldListExpectation, fieldValueExpectation } from "./fieldConstraint";
import { FieldPlan, type FieldPlanEntry } from "./fieldPlan";
import { mapEntriesOf } from "./mapEntries";
import type { BaseObject, DefaultOf } from "./types";
import type { ConstantModelRef } from "./via";

type Purified<O> = O extends BaseObject
  ? string
  : O extends BaseObject[]
    ? string[]
    : O extends Dayjs
      ? Dayjs
      : O extends object
        ? PurifiedModel<O>
        : O;
type PurifiedWithObjectToId<T, StateKeys extends keyof GetStateObject<T> = keyof GetStateObject<T>> =
  // key remapping collapses unknown/any to {}
  unknown extends T
    ? T
    : {
        [K in StateKeys as null extends T[K] ? never : K]: Purified<T[K]>;
      } & {
        [K in StateKeys as null extends T[K] ? K : never]?: Purified<T[K]> | undefined;
      };
export type PurifiedModel<T> = unknown extends T
  ? T
  : T extends (infer S)[]
    ? PurifiedModel<S>[]
    : T extends string | number | boolean | Dayjs | File
      ? T
      : T extends Map<infer K, infer V>
        ? Map<K, PurifiedModel<V>>
        : PurifiedWithObjectToId<T>;
// An `[Upload]` body purifies to `File[]`, but the browser hands a `FileList`; `HttpClient.makeBody` spreads both.
export type UploadableClientArg<T> = [T] extends [File[]] ? File[] | FileList : T;

export type PurifyFunc<Input, _DefaultInput = DefaultOf<Input>, _PurifiedInput = PurifiedModel<Input>> = (
  self: _DefaultInput,
  isChild?: boolean,
) => _PurifiedInput | null;

const getPurifyFn = (modelRef: Cls): ((value: unknown) => unknown) => {
  const [valueRef] = getNonArrayModel(modelRef);
  return PrimitiveRegistry.has(valueRef)
    ? (value: unknown) => (valueRef as unknown as typeof PrimitiveScalar)._serialize(value as never)
    : (value: unknown) => value as object;
};

const purify = (entry: FieldPlanEntry, value: unknown, self: Record<string, unknown>, arrDepth = entry.arrDepth) => {
  const { key, field } = entry;
  if (
    field.nullable &&
    (value === null ||
      value === undefined ||
      (typeof value === "number" && Number.isNaN(value)) ||
      (typeof value === "string" && !value.length))
  )
    return null;
  if (arrDepth > 0) {
    if (!Array.isArray(value))
      throw new ConstantValueError("invalidValue", `Invalid Array Value in ${key} for value ${value}`);
    const expected = fieldListExpectation(field, value);
    if (expected)
      throw new ConstantValueError(
        "invalidValue",
        `Invalid Array Length (expected ${expected}) in ${key} for value ${value}`,
      );
    if (field.optArrDepth === 0 && field.validate && !field.validate(value, self))
      throw new ConstantValueError(
        "invalidValue",
        `Invalid Array Value (Failed to pass validation) in ${key} for value ${value}`,
      );
    return value.map((v): unknown => purify(entry, v, v, arrDepth - 1));
  }
  if (entry.isMap && entry.of) {
    const [valueRef] = getNonArrayModel(entry.of as Cls);
    const purifyFn = PrimitiveRegistry.has(valueRef)
      ? getPurifyFn(valueRef)
      : (value: unknown) => makePurify(valueRef as unknown as ConstantModelRef)(value as object);
    return Object.fromEntries(mapEntriesOf(value).map(([key, val]) => [key, applyFnToArrayObjects(val, purifyFn)]));
  }
  if (entry.isClass) return makePurify(field.modelRef)(value as object, true) as object;
  if (field.modelRef === Date && dayjs(value as Date).isBefore(dayjs(new Date("0000"))))
    throw new ConstantValueError("invalidValue", `Invalid Date Value (Default) in ${key} for value ${value}`);
  if ([String, ID].includes(field.modelRef as unknown as StringConstructor | typeof ID) && (value === "" || !value))
    throw new ConstantValueError("invalidValue", `Invalid String Value (Default) in ${key} for value ${value}`);
  if (field.enum && !field.enum.has(value as never))
    throw new ConstantValueError(
      "invalidValue",
      `Invalid Enum Value in ${key}: ${String(value)} is not one of ${field.enum.values.join(", ")}`,
    );
  const expected = fieldValueExpectation(field, value);
  if (expected)
    throw new ConstantValueError("invalidValue", `Invalid Value (expected ${expected}) in ${key} for value ${value}`);
  if (field.validate && !field.validate(value, self))
    throw new ConstantValueError("invalidValue", `Invalid Value (Failed to pass validation) / ${value} in ${key}`);
  if (!field.nullable && !value && value !== 0 && value !== false && (field.modelRef as Cls) !== Any)
    throw new ConstantValueError("missingValue", `Invalid Value (Nullable) in ${key} for value ${value}`);
  return entry.primitive ? entry.primitive._serialize(value as never) : value;
};

export const makePurify = <I>(modelRef: ConstantModelRef<I>): PurifyFunc<I> =>
  ((self: Record<string, unknown>, isChild?: boolean): unknown => {
    try {
      if (isChild && !ConstantRegistry.isScalar(modelRef)) {
        const id = self.id as string;
        if (!id) throw new ConstantValueError("missingValue", `Invalid Value (No ID) for id ${modelRef.name}`);
        return id;
      }
      const result: Record<string, unknown> = {};
      for (const entry of FieldPlan.of(modelRef).entries) result[entry.key] = purify(entry, self[entry.key], self);
      return result;
    } catch (err) {
      if (isChild) throw err;
      Logger.debug(err as string);
      return null;
    }
  }) as PurifyFunc<I>;

/** @internal The fields a save of `self` would be refused for, which `purify` leaves at a `null` of the whole. */
export const unfitFieldsOf = (modelRef: ConstantModelRef, self: object): string[] => {
  const held = self as Record<string, unknown>;
  return FieldPlan.of(modelRef).entries.flatMap((entry) => {
    const value = held[entry.key];
    try {
      purify(entry, value, held);
      return [];
    } catch {
      return entry.kind === "scalar" ? unfitPathsOf(entry, value, entry.key) : [entry.key];
    }
  });
};
const unfitPathsOf = (entry: FieldPlanEntry, value: unknown, path: string): string[] => {
  const inside = Array.isArray(value)
    ? value.flatMap((item, idx) => (isFit(entry, item) ? [] : unfitPathsOf(entry, item, `${path}.${idx}`)))
    : isRecord(value)
      ? unfitFieldsOf(entry.field.modelRef, value).map((key) => `${path}.${key}`)
      : [];
  return inside.length ? inside : [path];
};
const isFit = (entry: FieldPlanEntry, item: unknown) =>
  isRecord(item) && !unfitFieldsOf(entry.field.modelRef, item).length;
