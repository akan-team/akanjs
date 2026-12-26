import { type Cls, FIELD_META, getNonArrayModel, type PrimitiveAgentFace, PrimitiveRegistry } from "akanjs/base";
import { isRecord } from "akanjs/common";
import type { FieldObject } from "./fieldInfo";
import { FieldPlan, type FieldPlanEntry } from "./fieldPlan";
import { mapEntriesOf } from "./mapEntries";
import { mapValuesOf } from "./mapValues";

/** Structural rather than `ConstantModelRef`, so anything holding the class can name it; read through `FIELD_META`. */
export interface MaskModel {
  name: string;
}

/** @internal */
export const maskFieldsOf = (model: MaskModel): FieldObject | null => {
  const fields = (model as unknown as { [key: symbol]: unknown })[FIELD_META];
  return fields && typeof fields === "object" ? (fields as FieldObject) : null;
};

type SeenPlans = Map<object, Set<FieldPlan>>;

const itemsOf = (value: unknown): unknown[] => {
  if (Array.isArray(value)) return value.flatMap(itemsOf);
  return isRecord(value) ? mapEntriesOf(value).map(([, item]) => item) : [];
};

const leakingPathsOf = (model: unknown, value: unknown, path: string, seen: SeenPlans): string[] => {
  if (Array.isArray(value)) return value.flatMap((item) => leakingPathsOf(model, item, `${path}*.`, seen));
  const plan = isRecord(value) ? FieldPlan.find(model) : null;
  if (!plan || !isRecord(value)) return [];
  const plans = seen.get(value) ?? new Set();
  if (plans.has(plan)) return [];
  seen.set(value, plans.add(plan));
  return plan.entries.flatMap(({ key, kind, isClass, field }) => {
    if (!(key in value)) return [];
    if (kind === "masked") return [`${path}${key}`];
    if (isClass) return leakingPathsOf(field.modelRef, value[key], `${path}${key}.`, seen);
    if (kind !== "map") return [];
    const { valueRef } = FieldPlan.mapValueOf(field);
    return itemsOf(value[key]).flatMap((item) => leakingPathsOf(valueRef, item, `${path}${key}.*.`, seen));
  });
};

/**
 * The paths of the `hidden`/`secret` fields `value` still carries, at every depth `mask` strips them; `visual` is cost,
 * not secrecy, so it never counts as a leak. An entry is written `*`, since the key of a Map is data too.
 * @internal
 */
export const leakingFieldsOf = (model: MaskModel, value: Record<string, unknown>): string[] => [
  ...new Set(leakingPathsOf(model, value, "", new Map())),
];

/**
 * Drops `hidden`, `secret` and `visual` fields for every AI-facing read, by the model named rather than the value's
 * class, so a spread or JSON copy masks the same; unlike `resolveReturn` it loads no relation.
 */
export const mask = (model: MaskModel, value: unknown): unknown => {
  if (Array.isArray(value)) return value.map((item: unknown) => mask(model, item));
  if (!isRecord(value)) return value;
  const plan = FieldPlan.find(model);
  if (!plan) return value;
  const masked: Record<string, unknown> = {};
  for (const entry of plan.entries) {
    if (entry.kind === "masked" || entry.visual || !(entry.key in value)) continue;
    masked[entry.key] = maskField(entry, value[entry.key]);
  }
  return masked;
};

/** @internal The primitive's `agent.read` through `arrDepth` array levels when it declares an agent face; the value otherwise. */
export const agentRead = (modelRef: unknown, value: unknown, arrDepth = 0): unknown => {
  const face = PrimitiveRegistry.agentOf(modelRef);
  return face ? readThrough(face, value, arrDepth) : value;
};

const readThrough = (face: PrimitiveAgentFace, value: unknown, arrDepth: number): unknown => {
  if (value === null || value === undefined) return value;
  if (arrDepth > 0 && Array.isArray(value)) return value.map((item) => readThrough(face, item, arrDepth - 1));
  return face.read(value);
};

const maskField = ({ field, kind, isClass, isMap, of, arrDepth }: FieldPlanEntry, value: unknown): unknown => {
  if (isClass) return mask(field.modelRef, value);
  if (kind === "map") return mapValuesOf(value, (item) => mask(FieldPlan.mapValueOf(field).valueRef, item));
  if (isMap) return readMapValues(of, value);
  return agentRead(field.modelRef, value, arrDepth);
};

const readMapValues = (of: unknown, value: unknown): unknown => {
  const [valueRef, arrDepth] = getNonArrayModel(of as Cls);
  if (!PrimitiveRegistry.agentOf(valueRef)) return value;
  return mapValuesOf(value, (item) => agentRead(valueRef, item, arrDepth));
};

/**
 * Drops only `hidden`/`secret`, for a saved form draft: `visual` is the user's work and a key the metadata does not
 * name (`id`) must survive. `for...in` because Date fields are enumerable prototype accessors.
 * @internal
 */
export const stripSecrets = (model: MaskModel, value: unknown): unknown => {
  if (Array.isArray(value)) return value.map((item: unknown) => stripSecrets(model, item));
  if (!isRecord(value)) return value;
  const plan = FieldPlan.find(model);
  if (!plan) return value;
  const stripped: Record<string, unknown> = {};
  for (const key in value) {
    const entry = plan.entryOf(key);
    if (entry?.kind === "masked") continue;
    if (entry?.isClass) stripped[key] = stripSecrets(entry.field.modelRef, value[key]);
    else if (entry?.kind === "map")
      stripped[key] = mapValuesOf(value[key], (item) => stripSecrets(FieldPlan.mapValueOf(entry).valueRef, item));
    else stripped[key] = value[key];
  }
  return stripped;
};
