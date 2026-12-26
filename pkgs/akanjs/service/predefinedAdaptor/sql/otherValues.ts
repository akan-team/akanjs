import { type DocumentOperatorNode, type DocumentQuery, isNoValue } from "akanjs/document";
import type { PathKind } from "./types";
import { encodeSqlValue, holdsObject, isUnstorable } from "./values";

const mostValues = 16;

const compared = (a: unknown, b: unknown) => {
  if (typeof a === "string" && typeof b === "string") return Buffer.compare(Buffer.from(a), Buffer.from(b));
  return Number(a) - Number(b);
};

//? Several values need the order the index has them in: bytes for a declared string, and for numbers their own. Any other
//? string is ordered by the database's locale on Postgres. One value needs no order: a row is before it or after it.
const areOrdered = (values: unknown[], kind: PathKind) => {
  if (kind === "text") return values.every((value) => typeof value === "string" && value.isWellFormed());
  return values.every(Number.isFinite) || (values.length === 1 && ["string", "boolean"].includes(typeof values[0]));
};

/**
 * The rows `ne` or `notOneOf` leaves, as the stretches of an index before, between and after its values. No row is in
 * two, and one without a value is in none, as in the condition. Null where the stretches are unknown or too many.
 */
export const otherValuesOf = (
  path: string,
  { op, value }: DocumentOperatorNode,
  kind: PathKind,
): DocumentQuery[] | null => {
  if (op !== "ne" && op !== "notOneOf") return null;
  const listed: unknown[] = op === "ne" ? [value] : Array.isArray(value) ? value : [];
  const asked = listed.filter((item) => !isNoValue(item) && !isUnstorable(item));
  if (asked.some((item) => Array.isArray(item) || holdsObject(item))) return null;
  const values = asked.map(encodeSqlValue);
  if (!values.length || !areOrdered(values, kind)) return null;
  const ordered = values.toSorted(compared).filter((item, idx, all) => !idx || compared(all[idx - 1], item));
  if (ordered.length > mostValues) return null;
  return [
    { [path]: { lt: ordered[0] } },
    ...ordered.map((after, idx) => ({
      [path]: { gt: after, ...(idx + 1 < ordered.length && { lt: ordered[idx + 1] }) },
    })),
  ];
};
