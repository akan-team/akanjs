import { FIELD_META, type PromiseOrObject } from "akanjs/base";
import type { ConstantModel } from "akanjs/constant";
import {
  type CRUDEventType,
  type DatabaseModel,
  type DocumentIndexDescriptor,
  DocumentSchema,
  getFilterMeta,
  type SaveEventType,
} from "akanjs/document";
import { IndexOrder, type SortTerms } from "../../service/predefinedAdaptor/sql/IndexOrder";

// Rows tie on any other key, a field most of them leave empty above all, and come back by id: an index that ends before
// it has every tied row read and sorted for one page.
const untiedSortKeys = new Set(["createdAt", "updatedAt", "id"]);
const indexedSortOf = (sortFields: SortTerms): SortTerms => {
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
  const [[lastKey, order]] = sortFields.slice(-1);
  if (index.unique || !lead.length || lead.includes("id")) return;
  const id = index.directed ? IndexOrder.directionOf(index, lastKey) : order;
  if (sortFields.every(([key], idx) => tail[idx] === key)) index.fields = { ...index.fields, id };
};

// One index gives a sort and its mirror, so both are written with the first key ascending.
const fromAscending = (sort: SortTerms) =>
  sort.map(([key, direction]) => [key, direction === sort[0][1] ? 1 : -1] as const);

// An index in other directions than the sort, or one that gives a sort in one direction as it is, may serve an order the
// app asks for by hand, and stays as it was written.
const directForSort = (index: DocumentIndexDescriptor, sortFields: SortTerms, uniform: SortTerms[]) => {
  const columns = Object.entries(index.fields);
  const at = IndexOrder.placeOf(index, sortFields);
  if (index.unique || index.directed || at < 1 || columns.slice(0, at).some(([key]) => key === "id")) return;
  if (columns.some(([, order]) => order !== 1 && order !== -1)) return;
  const written = sortFields.map(([key]) => [key, index.fields[key] as 1 | -1] as const);
  const sorted = fromAscending(sortFields);
  if (fromAscending(written).some(([, direction], idx) => direction !== sorted[idx][1])) return;
  const rest = columns.slice(at + sorted.length).map(([key]): [string, 1 | -1] => [key, 1]);
  const isComplete = indexedSortOf(sortFields).length === sorted.length;
  if (rest.length ? rest[0][0] === "id" : !isComplete) rest.splice(0, 1, ["id", sorted[sorted.length - 1][1]]);
  const lead = columns.slice(0, at).map(([key]) => [key, 1] as const);
  const directed = { fields: Object.fromEntries([...lead, ...sorted, ...rest]), directed: true } as const;
  const isLost = (sort: SortTerms) => IndexOrder.placeOf(index, sort) >= 0 && !IndexOrder.wayOf(directed, sort);
  if (!uniform.some(isLost)) Object.assign(index, directed);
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
  database.model._onSchema(schema);
  database.model._libsOnSchema(schema);
  const filterMeta = getFilterMeta(database.filter);
  const declared = [...schema.indexes];
  const indexedSortFieldKeys = new Set<string>();
  const sorts = Object.values(filterMeta.sort)
    .filter((sort) => !!sort && typeof sort === "object")
    .map((sort) => Object.entries(sort as Record<string, 1 | -1>))
    .filter((sortFields) => sortFields.length);
  const holdsList = (fields: DocumentIndexDescriptor["fields"]) =>
    Object.keys(fields).some((key) => constant.full[FIELD_META][key]?.getProps().isArray);
  const uniform = sorts.filter((sort) => !IndexOrder.isMixed(sort));
  const mixed = sorts.filter((sort) => IndexOrder.isMixed(sort) && !holdsList(Object.fromEntries(sort)));
  // The longest first: an index written for that one gives a shorter sort it begins with, and not the other way round.
  for (const sortFields of [...mixed].sort((one, other) => other.length - one.length))
    for (const index of declared) if (!holdsList(index.fields)) directForSort(index, sortFields, uniform);
  for (const sortFields of sorts) {
    const indexed = indexedSortOf(sortFields);
    const isDirected = mixed.includes(sortFields);
    if (indexed.length > sortFields.length && !IndexOrder.isMixed(sortFields))
      for (const index of declared) completeForSort(index, sortFields);
    const terms = isDirected ? fromAscending(indexed) : indexed;
    const fields = Object.fromEntries([["removedAt", 1] as const, ...terms]);
    const key = (isDirected ? Object.entries(fields) : Object.keys(fields)).join(",");
    if (indexedSortFieldKeys.has(key)) continue;
    indexedSortFieldKeys.add(key);
    schema.indexes.push({ fields, ...(isDirected && { directed: true as const }) });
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
