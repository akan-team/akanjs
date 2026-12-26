//? A Map field's value is a `Map` in a hydrated model and a plain object in one that went through `toJSON`.
export const mapEntriesOf = (value: unknown): [string, unknown][] =>
  value instanceof Map ? [...value.entries()] : Object.entries(value as Record<string, unknown>);

//? JSON writes a `Map` as `{}`: its entries would be lost and nothing would fail.
export const jsonValueOf = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (_key, item: unknown) => (item instanceof Map ? Object.fromEntries(item) : item)) ?? "null",
  );
