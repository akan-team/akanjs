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

export interface SearchIndexFile {
  /** Has what `run` writes outwait for minutes what another process writes, until `signal` is aborted. */
  patiently<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T>;
  /** What the disk has free, how much the database takes of it, and what of that is unused; null where it is not told. */
  disk(): { free: number; held: number; spare: number } | null;
  /** Renames a table, also where a view or a trigger of the app's own names what is gone. */
  renameTable(from: string, to: string): Promise<void>;
}

export interface SearchIndexOwner {
  getConnection(): AkanSqlClient;
  getMeta(key: string): Promise<string | undefined> | string | undefined;
  setMeta(key: string, value: string): Promise<void>;
  lockSchema?<T>(fn: () => Promise<T>): Promise<T>;
  transaction?<T>(fn: () => Promise<T>): Promise<T>;
  /** The index and the ref's triggers as the database holds them now; absent where no release's differ from another's. */
  searchLayout?(ref: string): string;
  /** Absent where the database is no file. */
  readonly searchFile?: SearchIndexFile;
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

/** Takes the mirror rows of `ref` after `after`, up to `upTo` or the end. */
export type RowIndexer = (ref: string, after: string, upTo: string | null) => Promise<void>;

export interface LackedRow {
  fid: number;
  size: number;
}

/** In bytes; `needed` is 0 for an index that is begun. */
export interface IndexRoom {
  needed: number;
  /** What has to stay free on the disk beside it. */
  reserved: number;
  free: number;
  /** Unused inside the file, so only the index can take it. */
  spare: number;
}

/** An index that is filled beside the one in place, and takes its place once it holds every row of the mirror. */
export interface IndexReplacement {
  isOpen(): Promise<boolean>;
  /** What tells the open one, begun for `hash`, from one that was begun anew for the same; null where none is. */
  begunFor(hash: string): Promise<string | null>;
  drop(): Promise<void>;
  /** Whether the disk has so little left that whatever else is written to it needs the rest. */
  isCramped(): Promise<boolean>;
  /** The next rows it lacks after `after`, `limit` at most, and how far that look went; null at the end. */
  lacking(after: number, limit: number): Promise<{ rows: LackedRow[]; upTo: number } | null>;
  /** Indexes the rows it lacks between the two. */
  copy(from: number, to: number): Promise<void>;
  /** Notes that the one `begun` tells lacks none any more, for a start to put in place what this run does not. */
  noteWhole(begun: string): Promise<void>;
  /** As `begunFor`, for one that is noted as whole and lacks none. */
  wholeFor(hash: string): Promise<string | null>;
  /** The one in place, where it has more bytes than a server can take away while it answers; null where it has not. */
  oversize(): Promise<{ table: string; size: number; most: number } | null>;
  /** Reads the one in place from the disk, so that taking it away does not wait for that; `onStep` tells to go on. */
  readAhead(onStep: (ms: number) => Promise<boolean>): Promise<void>;
  /** Runs under the owner's schema lock, on an index that lacks none. */
  takePlace(): Promise<void>;
}

/** What differs between fts5 and Postgres; `SearchIndex` owns the rest (disabled marker, hashes, claims, backfill). */
export interface SearchEngine {
  /** What the index structure is built from; a change rebuilds it from `search_doc`. */
  schemaDescriptor(): unknown;
  /** Makes what the schema needs of the whole database. Runs before `ensureSchema`, outside its lock. */
  prepare?(): Promise<void>;
  /**
   * Runs under the owner's schema lock or write transaction. `current` means the stored descriptor matches, so only a
   * missing index is rebuilt. `hash` names the descriptor. Returns the columns the mirror gained, for which every ref
   * is written anew. `room` is told where the index in place is not the one described: a `replacement` is open
   * then and still to be filled, unless there is too little.
   */
  ensureSchema(current: boolean, hash: string): Promise<{ gained: string[]; room?: IndexRoom }>;
  readonly replacement?: IndexReplacement;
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
  /** Looks which index is being filled, and returns what indexes the mirror rows of a stretch that it lacks. */
  rowIndexer?(): Promise<RowIndexer>;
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
