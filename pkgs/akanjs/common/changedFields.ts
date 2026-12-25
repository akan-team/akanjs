/**
 * Beside `data` in the body of `update<Model>`: the fields its caller changed, or each of them with the value it was
 * read with. A server older than it reads the declared arguments alone and takes `data` whole.
 */
export const changedFieldsKey = "$changed";

export type ChangedFields = readonly string[] | Readonly<Record<string, unknown>>;

export const namesOfChanged = (changed: ChangedFields): readonly string[] =>
  Array.isArray(changed) ? (changed as readonly string[]) : Object.keys(changed);
