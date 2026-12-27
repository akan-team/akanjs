interface AskedDates {
  /** How many fields on screen show a date nobody chose, by the very object the form holds. */
  fields: Map<object, number>;
  listeners: Set<() => void>;
  changes: number;
}

// Interned: a route bundle inlines this file for the date fields and `EditModal`, apart from the `akanjs/store` vendor.
const askedDatesKey = Symbol.for("akanjs.store.askedDates");
const askedDatesHolder = globalThis as Record<symbol, AskedDates | undefined>;
const asked: AskedDates = (askedDatesHolder[askedDatesKey] ??= { fields: new Map(), listeners: new Set(), changes: 0 });

const count = (date: object, by: 1 | -1) => {
  const fields = (asked.fields.get(date) ?? 0) + by;
  if (fields) asked.fields.set(date, fields);
  else asked.fields.delete(date);
  asked.changes += 1;
  for (const listener of asked.listeners) listener();
};

export const askDate = (date: object) => {
  count(date, 1);
  return () => count(date, -1);
};

export const isAskedDate = (date: object) => asked.fields.has(date);

export const askedDateChanges = () => asked.changes;

export const onAskedDates = (listener: () => void) => {
  asked.listeners.add(listener);
  return () => void asked.listeners.delete(listener);
};
