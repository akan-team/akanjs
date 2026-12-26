import type { ConstantModel, textFieldRoles } from "akanjs/constant";
import type { DatabaseModel, SearchColumn } from "akanjs/document";
import type { AkanSqlClient, SearchFound } from "../types";

export const DOC_TABLE = "search_doc";
export const FTS_TABLE = "search_fts";
export const REF_META_PREFIX = "search:ref:";

export type SearchColumns = Record<(typeof textFieldRoles)[number], string> & {
  /** What tells one tenant's rows from another's; absent where the planner picks them out by itself. */
  scope?: string;
};
export type ModelTriggers = [name: string, sql: string][];

export interface SearchIndexOwner {
  getConnection(): AkanSqlClient;
  getMeta(key: string): Promise<string | undefined> | string | undefined;
  setMeta(key: string, value: string): Promise<void>;
  lockSchema?<T>(fn: () => Promise<T>): Promise<T>;
  transaction?<T>(fn: () => Promise<T>): Promise<T>;
  /** The index and the ref's triggers as the database holds them now; absent where no release's differ from another's. */
  searchLayout?(ref: string): string;
  /** Runs `run` with the patience of a start for what another process writes. */
  preparing?<T>(run: () => Promise<T>): Promise<T>;
  /** The open transaction the caller is in. */
  transactionKey?(): object | undefined;
}

// `ref` names both the model table and the `search_doc."ref"` value — the mirror keys rows by table name.
export interface SearchQuery {
  ref: string;
  text: string;
  prefix: boolean;
  columns: readonly SearchColumn[] | undefined;
  weights: readonly number[];
  /** Each list holds a value every wanted row has, so an engine may skip the rows without one. */
  scopes?: readonly (readonly string[])[];
  /** Whether the mirror is known to hold each live row of the model and no other. */
  isWhole?: boolean;
  /** Whether `scopes` and the text are all the filter asks. */
  isAll?: boolean;
}

/** What differs between fts5 and Postgres; `SearchIndex` owns the rest (disabled marker, hashes, claims, backfill). */
export interface SearchEngine {
  /** What the index structure is built from; a change rebuilds it from `search_doc`. */
  schemaDescriptor(): unknown;
  /**
   * Runs under the owner's schema lock or write transaction. `current` means the stored descriptor matches, so only a
   * missing index is rebuilt. Returns the columns the mirror gained: every ref is then written anew.
   */
  ensureSchema(current: boolean): Promise<string[]>;
  /**
   * One SQL expression per role over the `alias` row, or null when the model declares no text role. `isForTable` where
   * a statement reads the rows of the model's table as `alias`, and no trigger hands it one.
   */
  columns(
    constant: ConstantModel,
    database: DatabaseModel,
    alias: "NEW" | "OLD",
    scopePaths?: readonly string[],
    isForTable?: boolean,
  ): SearchColumns | null;
  /** The DDL that keeps a ref's mirror rows current. Hashed, so a template change rebuilds the ref. */
  modelTriggers(ref: string, next: SearchColumns, prev: SearchColumns | null): ModelTriggers;
  /** Whether the database holds these very triggers, and not another release's or none. */
  holdsModelTriggers(ref: string, triggers: ModelTriggers): Promise<boolean>;
  /** Puts these in the place of what is there. */
  createModelTriggers(ref: string, triggers: ModelTriggers): Promise<void>;
  dropModelTriggers(ref: string): Promise<void>;
  /** Whether the index in place names the scope of each row; one an earlier release put there does not. */
  holdsScope(): Promise<boolean>;
  /** Indexes the mirror rows after `after`, up to `upTo` or the end, that `ensureSchema` left out of a new index. */
  indexRows?(ref: string, after: string, upTo: string | null): Promise<void>;
  /** Follows the backfill's `WHERE`. */
  readonly backfillLock: string;
  /**
   * Put before a column in a condition no index is to be read by. SQLite takes an index that leads with `removedAt` for
   * a stretch of live ids, and reads and sorts every live row for each.
   */
  readonly unindexed: string;
  /** About how long a model row's text is. */
  readonly rowSize: string;
  /** Of how many rows at most to ask it at once. */
  readonly sizesAtOnce: number;
  /** How long a backfill leaves the database to others between two steps. */
  readonly backfillRestMs: number;
  /** Whether `merge` folds anything; an index that keeps no segments has nothing to fold on a timer. */
  readonly merges: boolean;
  merge(): Promise<void>;
  /** Counts the index again after many rows were written; absent where a plan does not rest on the counts. */
  analyze?(): Promise<void>;
  /** Null matches nothing. */
  join(query: SearchQuery): SearchFound | null;
}
