import { FIELD_META } from "akanjs/base";

/** @internal A default nothing else holds: arrays, plain objects and models are made anew, any other value is kept. */
export const ownCopyOf = <T>(value: T): T => copied(value) as T;

const copied = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(copied);
  if (typeof value !== "object" || value === null) return value;
  const proto = Object.getPrototypeOf(value) as (object & { constructor?: unknown }) | null;
  if (proto !== null && proto !== Object.prototype)
    return isModel(proto.constructor) ? new proto.constructor(value) : value;
  const copy = Object.create(proto) as Record<string, unknown>;
  for (const [key, item] of Object.entries(value)) copy[key] = copied(item);
  return copy;
};

const isModel = (cls: unknown): cls is new (source: object) => object => typeof cls === "function" && FIELD_META in cls;
