/** A value as the row's JSON holds it: a date is its milliseconds, a relation its id, a Map an object. */
export type Plain = string | number | boolean | null | Plain[] | PlainObject;
export interface PlainObject {
  [key: string]: Plain;
}

export type DrawnKind = "String" | "Int" | "Float" | "Boolean" | "Date" | "ID" | "Enum" | "Relation" | "Object";

export interface DrawnField {
  kind: DrawnKind;
  many?: "list" | "map";
  optional?: true;
  default?: Plain;
  text?: "title" | "desc" | "tag" | "filter";
  secret?: true;
  fields?: DrawnFields;
}
export interface DrawnFields {
  [name: string]: DrawnField;
}

export interface DrawnIndex {
  fields: Record<string, 1 | -1>;
  unique?: true;
  /** Over the rows these conditions hold for alone: `removedAt` is null, so that a removed row gives its value back. */
  where?: DrawnCondition[];
}

export type DrawnOperator =
  | "is"
  | "eq"
  | "ne"
  | "oneOf"
  | "notOneOf"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "between"
  | "has"
  | "contains"
  | "exists"
  | "missing"
  | "empty";

export interface DrawnCondition {
  path: string;
  op: DrawnOperator;
  value?: Plain;
  /** Written as `{ [op]: value }` in place of `q[op](value)`. */
  short?: true;
}

export type DrawnQuery =
  | { all: DrawnQuery[] }
  | { any: DrawnQuery[] }
  | { not: DrawnQuery }
  | { where: DrawnCondition[] }
  | { search: string; prefix?: true };

export type DrawnUpdateOperator =
  | "is"
  | "set"
  | "unset"
  | "inc"
  | "mul"
  | "min"
  | "max"
  | "push"
  | "pull"
  | "addToSet"
  | "setOnInsert";

export interface DrawnChange {
  path: string;
  op: DrawnUpdateOperator;
  value?: Plain;
}

export interface DrawnRecord {
  id: string;
  createdAt?: number;
  updatedAt?: number;
  removedAt?: number;
  doc: PlainObject;
}

export type DrawnSort = [path: string, direction: 1 | -1][];

export interface DrawnRead {
  do: "read";
  query: DrawnQuery;
  sort?: DrawnSort;
  skip?: number;
  limit?: number;
  select?: string[];
  withRemoved?: true;
}

export interface DrawnGroup {
  do: "group";
  query: DrawnQuery;
  by?: string[];
  day?: string;
  utcOffset?: number;
  sum?: string[];
  min?: string[];
  max?: string[];
}

export interface DrawnUpdate {
  do: "updateOne" | "updateMany";
  query: DrawnQuery;
  update: DrawnChange[];
  touch?: false;
  withRemoved?: true;
  upsert?: true;
  batches?: true;
}

export type DrawnStep = { after?: number } & (
  | DrawnRead
  | DrawnGroup
  | DrawnUpdate
  | { do: "insight"; query: DrawnQuery }
  | { do: "latestPer"; query: DrawnQuery; by: string; at?: string }
  | { do: "create"; records: DrawnRecord[] }
  | { do: "save"; id: string; patch: PlainObject; touch?: false }
  | { do: "remove"; id: string }
  | { do: "removeOne"; query: DrawnQuery }
  | { do: "removeMany"; query: DrawnQuery; batches?: true }
  | { do: "purge"; query: DrawnQuery; limit?: number }
  | {
      do: "upsertById";
      record: DrawnRecord;
      where?: DrawnQuery;
      withRemoved?: true;
      preserveTimestamps?: true;
    }
  | { do: "bulkWrite"; operations: { query: DrawnQuery; update: DrawnChange[]; upsert?: true }[] }
  | { do: "transaction"; steps: DrawnStep[]; fails?: true }
);

export interface DrawnInsightField {
  sum?: string;
  where: DrawnCondition[];
}

export interface DrawnCase {
  fields: DrawnFields;
  indexes: DrawnIndex[];
  /** The sorts the model's filter declares, each of which has an index. */
  sorts: DrawnSort[];
  insight: DrawnInsightField[];
  /** Whether an embedded value is given as an instance of its class, not as a plain object. */
  instances?: true;
  steps: DrawnStep[];
}

export const baseFields: DrawnFields = {
  id: { kind: "ID" },
  createdAt: { kind: "Date" },
  updatedAt: { kind: "Date" },
  removedAt: { kind: "Date", optional: true },
};
