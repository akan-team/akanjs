import type { DocumentQuery } from "akanjs/document";
import type { AkanSqlClient, PathKind, SqlFrag } from "../types";

/** What names a side table; no model can start with it. */
export const MEMBER_TABLE_PREFIX = "_has_";
export const MEMBER_VALUE = `"_v"`;
export const MEMBER_ID = `"_id"`;

export interface MemberKey {
  path: string;
  kind: PathKind;
  isColumn: boolean;
  /** The column of the side table, quoted. */
  column: string;
  /** What the model table holds, as an index on it would name it. */
  expr: string;
}

/** What a declaration on a list field asks for: one row per distinct element of each live row. */
export interface MemberSpec {
  table: string;
  /** The list field. */
  list: string;
  /** The keys before the list, which a filter has to name. */
  lead: MemberKey[];
  /** The keys after it. */
  tail: MemberKey[];
  where?: DocumentQuery;
  predicate?: string;
}

export interface MemberIndex extends MemberSpec {
  /** The side table: it carries a hash of all it is made of, so two declarations never share one. */
  name: string;
  metaKey: string;
  /** The table is in use, and an earlier release took other elements from the rows it is filled with. */
  isRefilled?: boolean;
}

/** What differs between the side tables of the two databases. */
export interface MemberEngine {
  /** Makes the table and what keeps it. */
  definition(name: string, spec: MemberSpec): string[];
  /** What the name is a hash of, where that is no longer the definition. */
  signature?(spec: MemberSpec): string[];
  /** Of the rows of `spec`, those the release `signature` is of took other elements from. */
  leftOut?(spec: MemberSpec): MemberSpec;
  /** Whether the table and all that keeps it are there. */
  isWhole(client: AkanSqlClient, name: string, table: string): Promise<boolean>;
  drop(name: string, table: string): string[];
  /**
   * Brings what keeps a table up to date where another version made it, under the name it has, and tells whether the rows
   * that version left out are still to be taken in.
   */
  renew?(client: AkanSqlClient, name: string, spec: MemberSpec): Promise<boolean>;
  /** Copies the elements of the rows after one id, up to another. */
  fill(name: string, spec: MemberSpec): string;
  /** Takes out what the release `signature` is of copied from the same rows. */
  takeOut?(name: string, spec: MemberSpec): string;
  /** Null where the side table cannot tell which rows hold `value`. */
  holds(value: unknown): (SqlFrag & { isExact: boolean }) | null;
  /** Null where `value` compares with the field in another way than with its key. */
  equals(key: MemberKey, value: unknown): SqlFrag | null;
  within(key: MemberKey, op: "gt" | "gte" | "lt" | "lte", value: unknown): SqlFrag | null;
}
