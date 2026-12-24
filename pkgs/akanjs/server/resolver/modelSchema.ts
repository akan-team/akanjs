import type { PromiseOrObject } from "akanjs/base";
import type { ConstantModel } from "akanjs/constant";
import {
  type CRUDEventType,
  type DatabaseModel,
  type DocumentIndexDescriptor,
  DocumentSchema,
  getFilterMeta,
  type SaveEventType,
} from "akanjs/document";

// Rows tie on any other key, a field most of them leave empty above all, and come back by id: an index that ends before
// it has every tied row read and sorted for one page.
const untiedSortKeys = new Set(["createdAt", "updatedAt", "id"]);
const indexedSortOf = (sortFields: [string, 1 | -1][]): [string, 1 | -1][] => {
  const [lastKey, direction] = sortFields[sortFields.length - 1];
  return untiedSortKeys.has(lastKey) || sortFields.some(([key]) => key === "id")
    ? sortFields
    : [...sortFields, ["id", direction]];
};

// SQLite reads the index that gives the whole order sooner than a declared one short of the id, however few rows that one
// leaves: a list of one status walked the rows of every status.
const completeForSort = (index: DocumentIndexDescriptor, sortFields: [string, 1 | -1][]) => {
  const columns = Object.keys(index.fields);
  const [lead, tail] = [columns.slice(0, -sortFields.length), columns.slice(-sortFields.length)];
  const [direction, ...others] = new Set(sortFields.map(([, order]) => order));
  if (index.unique || !lead.length || lead.includes("id") || others.length) return;
  if (sortFields.every(([key], idx) => tail[idx] === key)) index.fields = { ...index.fields, id: direction };
};

const beginsWith = ({ fields, where }: DocumentIndexDescriptor, keys: string[]) => {
  const columns = Object.entries(fields);
  return (
    !where &&
    columns.every(([, order]) => Math.abs(Number(order)) === 1) &&
    keys.every((key, idx) => columns[idx]?.[0] === key)
  );
};

export const modelSchemaOf = (constant: ConstantModel, database: DatabaseModel): DocumentSchema => {
  const schema = new DocumentSchema();
  database.model._onSchema(schema as any);
  database.model._libsOnSchema(schema as any);
  const filterMeta = getFilterMeta(database.filter);
  const declared = [...schema.indexes];
  const indexedSortFieldKeys = new Set<string>();
  for (const sort of Object.values(filterMeta.sort)) {
    if (!sort || typeof sort !== "object") continue;
    const sortFields = Object.entries(sort as Record<string, 1 | -1>);
    if (!sortFields.length) continue;
    const indexed = indexedSortOf(sortFields);
    if (indexed.length > sortFields.length) for (const index of declared) completeForSort(index, sortFields);
    const fields = Object.fromEntries([["removedAt", 1] as const, ...indexed]);
    const key = Object.keys(fields).join(",");
    if (indexedSortFieldKeys.has(key)) continue;
    indexedSortFieldKeys.add(key);
    schema.index(fields);
  }
  // Non-base fields live in the `_doc` JSON column: without this index every cascade lookup is a table scan. One short of
  // `removedAt` does not stand for it: a removal of many rows would read again, batch by batch, those it has removed.
  for (const { typeKey, key } of constant.full.cascade.removeWith.values()) {
    const keys = ["removedAt", ...(typeKey ? [typeKey] : []), key];
    if (schema.indexes.some((index) => beginsWith(index, keys))) continue;
    schema.index(Object.fromEntries(keys.map((path) => [path, 1] as const)));
  }
  return schema;
};

export const schemaListenerOf = (schema: DocumentSchema, phase: "pre" | "post") => {
  return (type: SaveEventType, listener: (doc: any, type: CRUDEventType, previous?: any) => PromiseOrObject<void>) => {
    const hook = function (this: any, _next?: () => void, crudType?: CRUDEventType, previous?: any) {
      return listener(this, crudType ?? "update", previous);
    };
    if (phase === "pre") schema.pre(type, hook);
    else schema.post(type, hook);
    return () => {
      if (phase === "pre") schema.removePre(type, hook);
      else schema.removePost(type, hook);
    };
  };
};

export type SchemaListener = ReturnType<typeof schemaListenerOf>;
