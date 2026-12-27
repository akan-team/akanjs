import { mapEntriesOf } from "./mapEntries";

/** Each value of a Map field, or of a list of them, through `read`; a plain object comes back, as JSON writes no `Map`. */
export const mapValuesOf = (value: unknown, read: (item: unknown) => unknown): unknown => {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => mapValuesOf(item, read));
  return Object.fromEntries(mapEntriesOf(value).map(([key, item]) => [key, read(item)]));
};
