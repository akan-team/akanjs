import { isRecord } from "akanjs/common";
import { FieldPlan } from "akanjs/constant";

/** A form as a save sends it: an optional text that is empty is none, also where somebody typed one and cleared it. */
export const emptiedAsNone = (modelRef: unknown, plain: unknown): unknown => {
  if (Array.isArray(plain)) return plain.map((item) => emptiedAsNone(modelRef, item));
  const plan = FieldPlan.find(modelRef);
  if (!plan || !isRecord(plain)) return plain;
  return Object.fromEntries(
    Object.entries(plain).map(([key, value]) => {
      const entry = plan.entryOf(key);
      if (value === "" && entry?.field.nullable) return [key, null];
      return [key, entry?.kind === "scalar" ? emptiedAsNone(entry.field.modelRef, value) : value];
    }),
  );
};
