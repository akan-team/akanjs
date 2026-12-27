import { isNoValue } from "akanjs/document";
import type { ModelPathRef } from "../../../document/modelPath";
import type { PathKind, QueryLeafOps, SqlFrag } from "./types";
import { isUnstorable, NO_ROW } from "./values";

interface ListConditionOptions {
  kind?: PathKind;
  negated: boolean;
  /** Whether the field holds a list itself: one that is not there holds none of the values, which is an answer. */
  isList?: boolean;
  /** The condition on the values that are left, of which there is at least one. */
  holds: (values: unknown[]) => SqlFrag;
}

/** A list without the nulls in it: bound, SQL has them unsettle a `NOT IN` on SQLite and pass on Postgres. */
export const listCondition = (
  leaf: QueryLeafOps,
  path: ModelPathRef,
  listed: unknown[],
  { kind, negated, isList = false, holds }: ListConditionOptions,
): SqlFrag => {
  //? Left out, not refused: a loader asks for the keys of many callers in one list.
  const asked = listed.filter((item) => !isNoValue(item));
  const values = asked.filter((item) => !isUnstorable(item));
  if (values.length) return holds(values);
  if (negated && asked.length && !isList) return leaf.ne(path, null, kind);
  return { sql: negated ? "1 = 1" : NO_ROW, params: [] };
};
