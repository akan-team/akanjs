//? A Map field's value is a `Map` in a hydrated model and a plain object in one that went through `toJSON`.
export const mapEntriesOf = (value: unknown): [string, unknown][] =>
  value instanceof Map ? [...value.entries()] : Object.entries(value as Record<string, unknown>);
