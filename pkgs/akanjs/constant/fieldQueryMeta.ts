import { FIELD_META } from "akanjs/base";
import { isRecord } from "akanjs/common";
import { ConstantRegistry } from "./constantRegistry";

/** @internal The query a field's value counts, declared with `.meta(...)`; read structurally, so any builder can produce it. */
export interface FieldQueryMeta {
  refName: string;
  /** One of that model's declared filter keys. */
  queryKey: string | null;
  /** A thunk is read when the query is applied, so an arg relative to now stays current. */
  queryArgs?: unknown[] | (() => unknown[]);
}

const isFieldQueryMeta = (meta: unknown): meta is FieldQueryMeta => {
  if (!isRecord(meta)) return false;
  const { refName, queryKey, queryArgs } = meta;
  if (typeof refName !== "string" || !refName) return false;
  if (queryKey !== null && typeof queryKey !== "string") return false;
  return queryArgs === undefined || Array.isArray(queryArgs) || typeof queryArgs === "function";
};

/** @internal */
export const fieldQueryMetaOf = (refName: string, field: string): FieldQueryMeta | undefined => {
  const cnst = ConstantRegistry.getDatabase(refName, { allowEmpty: true });
  const fieldMap = cnst?.full[FIELD_META];
  const meta = fieldMap?.[field]?.meta;
  return isFieldQueryMeta(meta) ? meta : undefined;
};
