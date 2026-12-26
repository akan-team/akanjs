import type { IndexAdvice } from "./filterWalk";

const FIELD = String.raw`json_extract\("_doc", '\$\.([\w.]+)'\)`;
const SUMMED = new RegExp(
  String.raw`SUM\(CASE WHEN json_type\("_doc", '\$\.([\w.]+)'\) IN \('integer', 'real'\) THEN ${FIELD} END\)`,
  "g",
);
const ASKED = new RegExp(String.raw`(?:${FIELD}|"(createdAt|updatedAt)")( (?:= \?|IN \(|IS NULL))?`, "g");
//? An index of the fields answers none of these: a document, a row by its id, a search.
const ELSEWHERE = /"_doc"|"id"|\bJOIN\b/;

/** The index that would hold all a sum on SQLite asks for: what is equal first, what is added last. */
export const sumIndexOf = (
  sql: string,
  declares: (path: string) => boolean,
  isHeld: (paths: readonly string[]) => boolean,
): IndexAdvice | null => {
  const summed: string[] = [];
  const asked = sql.replace(SUMMED, (_, path: string) => {
    summed.push(path);
    return "";
  });
  if (!summed.length || ELSEWHERE.test(asked.replace(ASKED, ""))) return null;
  const terms = [...asked.matchAll(ASKED)].map(([, path, column, equal]) => ({
    path: path ?? column ?? "",
    isEqual: !!equal,
  }));
  const equal = terms.filter(({ isEqual }) => isEqual);
  const paths = [...new Set([...[...equal, ...terms].map(({ path }) => path), ...summed])];
  const isDeclared = (path: string) => path === "createdAt" || path === "updatedAt" || declares(path);
  if (!paths.every(isDeclared) || isHeld(paths)) return null;
  const keys = ["removedAt", ...paths].map((path) => `${path.includes(".") ? `"${path}"` : path}: 1`);
  return { fields: [...new Set(summed)], line: `schema.index({ ${keys.join(", ")} });`, isSum: true };
};
