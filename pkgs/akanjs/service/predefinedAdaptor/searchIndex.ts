import { Logger } from "akanjs/common";
import type { ConstantModel } from "akanjs/constant";
import { Err } from "akanjs/dictionary";
import type { DatabaseModel, DocumentQuery } from "akanjs/document";
import { DocumentStoreError } from "../documentStoreError";
import { BackfillPace } from "./sql/search/backfillPace";
import { Fts5SearchEngine } from "./sql/search/fts5";
import { SearchMirror } from "./sql/search/mirror";
import { SearchScope } from "./sql/search/scope";
import {
  DOC_TABLE,
  type ModelTriggers,
  REF_META_PREFIX,
  type SearchColumns,
  type SearchEngine,
  type SearchIndexOwner,
  type SearchQuery,
} from "./sql/search/types";
import { StatementProbe } from "./sql/statementProbe";
import { descriptorHash, quoteIdent } from "./sql/values";

export { Fts5SearchEngine } from "./sql/search/fts5";
export { PostgresSearchEngine } from "./sql/search/postgres";
export type { SearchEngine, SearchIndexOwner, SearchQuery } from "./sql/search/types";
/** @internal */
export const DEFAULT_TOKENIZER = "unicode61 remove_diacritics 2";

const SCHEMA_META_KEY = "search:schema";
const DISABLED_META_KEY = "search:disabled";
const LOCK_META_PREFIX = "search:lock:";
// A crashed process's claim is reclaimed after this; a live backfill renews its own.
const LOCK_TTL_MS = 10 * 60 * 1000;
const ANALYZED_ROWS = 5000;
const START_WAIT_MS = 3000;
const OPTIMIZE_LOCK_REF = "__optimize";
export const OPTIMIZE_CRON_KEY = "searchIndexOptimize";
// Off-peak and not on the hour, so it does not pile onto every other cron in the fleet.
export const OPTIMIZE_CRON = "17 4 * * *";
export const RETRY_INTERVAL_KEY = "searchIndexRetry";
// Inside `LOCK_TTL_MS`, so a ref another process rebuilt returns within minutes, not at the next boot.
export const RETRY_INTERVAL_MS = 60_000;
// Positional over `searchColumns`; `filter` weighs 0 — matchable, but never outranking a real title hit.
export const DEFAULT_SEARCH_WEIGHTS = [10, 1, 3, 0];
// Each term is bound once per searched column (twice under a Postgres trigram), so the typed text sizes the statement.
export const DEFAULT_SEARCH_MAX_TERMS = 32;
export const DEFAULT_SEARCH_MAX_LENGTH = 1000;

export interface SearchIndexOptions {
  enabled: boolean;
  tokenizer: string;
  maxTerms?: number;
  maxLength?: number;
  /** What the backfills of one database may keep a start waiting, together. */
  startWaitMs?: number;
}

interface RefPlan {
  ref: string;
  /** What the backfill reads off the model's table: the text the triggers write, put another way. */
  columns: SearchColumns;
  triggers: ModelTriggers;
  hash: string;
}

/** Unset means enabled; an unrecognised value fails the boot, since a typo like `ture` would look like the default. */
export const parseSearchEnabled = (value: string | undefined) => {
  if (value === undefined || value.trim() === "") return true;
  const normalized = value.trim().toLowerCase();
  if (normalized === "1" || normalized === "true") return true;
  if (normalized === "0" || normalized === "false") return false;
  throw new DocumentStoreError(
    "searchMisconfigured",
    `Invalid AKAN_SEARCH_ENABLED value: "${value}". Use 1/true or 0/false.`,
  );
};

/** The `search_doc` mirror is trigger-maintained, not hook-maintained: `updateOneByQuery` and friends fire no hooks. */
export class SearchIndex {
  readonly #owner: SearchIndexOwner;
  readonly #engine: SearchEngine;
  readonly #enabled: boolean;
  readonly #maxTerms: number;
  readonly #maxLength: number;
  readonly #logger = new Logger("SearchIndex");
  readonly #claims = new Map<string, string>();
  // Refs another process held at boot: not waited on, but retried, since nothing else would return to them.
  readonly #pending = new Map<string, [ConstantModel, DatabaseModel]>();
  readonly #scopePaths = new Map<string, readonly string[]>();
  // Only a mirror this process saw whole may be read by scope: a row not yet rewritten names none.
  readonly #scoped = new Map<string, string | undefined>();
  readonly #pace: BackfillPace;
  // One ref at a time: side by side, one would write in the gap another leaves to the other processes.
  #lane: Promise<unknown> = Promise.resolve();
  #startWaitMs: number;
  readonly #startWaited = Promise.withResolvers<null>();
  readonly #behindStart = new Set<string>();
  #isClosed = false;
  readonly #closed = Promise.withResolvers<void>();

  constructor(
    owner: SearchIndexOwner,
    {
      enabled,
      tokenizer,
      maxTerms = DEFAULT_SEARCH_MAX_TERMS,
      maxLength = DEFAULT_SEARCH_MAX_LENGTH,
      startWaitMs = START_WAIT_MS,
    }: SearchIndexOptions,
    engine: SearchEngine = new Fts5SearchEngine(owner, tokenizer),
  ) {
    this.#owner = owner;
    this.#enabled = enabled;
    this.#maxTerms = maxTerms;
    this.#maxLength = maxLength;
    this.#engine = engine;
    this.#startWaitMs = startWaitMs;
    this.#pace = new BackfillPace(engine.backfillRestMs);
  }

  get enabled() {
    return this.#enabled;
  }

  async ensureSchema() {
    if (!this.#enabled) {
      // The marker makes re-enabling rebuild every ref: writes made while search was off never reached the mirror.
      await this.#owner.setMeta(DISABLED_META_KEY, "1");
      this.#logger.info("Search index disabled by AKAN_SEARCH_ENABLED; model triggers will be dropped");
      return;
    }
    const hash = await descriptorHash(this.#engine.schemaDescriptor());
    const ensure = async () => {
      if (await this.#owner.getMeta(DISABLED_META_KEY)) {
        await this.#clearRefHashes();
        await this.#owner.getConnection().execute(`DELETE FROM "_akan_meta" WHERE "key" = ?`, [DISABLED_META_KEY]);
        this.#logger.info("Search index re-enabled; every ref will be reconciled");
      }
      const current = (await this.#owner.getMeta(SCHEMA_META_KEY)) === hash;
      const added = await this.#engine.ensureSchema(current);
      if (added.length) {
        await this.#clearRefHashes();
        this.#logger.info(`Search mirror gained ${added.join(", ")}; every ref will be reconciled`);
      }
      if (!current) await this.#owner.setMeta(SCHEMA_META_KEY, hash);
    };
    // One locked turn reads and writes the hash (SQLite's write transaction spans processes): only the first rebuilds.
    const owner = this.#owner;
    if (owner.lockSchema) await owner.lockSchema(ensure);
    else if (owner.transaction) await owner.transaction(ensure);
    else await ensure();
  }

  /**
   * Returns whether this ref's mirror is now current. `false` means it is still being written, by another process or
   * behind this start, which waits a few seconds and no longer. `scopePaths` are the fields a search is narrowed by;
   * left out, those of the last call stand.
   */
  async ensureRef(constant: ConstantModel, database: DatabaseModel, scopePaths?: readonly string[]) {
    if (scopePaths) this.#scopePaths.set(database.refName, scopePaths);
    const plan = await this.#planOf(constant, database);
    if (!plan || (await this.#isWritten(plan))) return this.#note(database.refName, true);
    const written = this.#write(plan, constant, database);
    //? In a transaction the caller's own table may not be there for anyone else yet, and nothing outlasts it.
    if (this.#owner.transactionKey?.()) return await written;
    const inTime = await Promise.race([written, this.#startWaited.promise]);
    return inTime ?? this.#goOnWithout(plan.ref, written, () => this.#pending.set(plan.ref, [constant, database]));
  }

  /** `ensureRef` for a caller that waits for all of it. */
  async #ensureWhole(constant: ConstantModel, database: DatabaseModel) {
    const plan = await this.#planOf(constant, database);
    if (!plan || (await this.#isWritten(plan))) return this.#note(database.refName, true);
    return await this.#write(plan, constant, database);
  }

  #note(ref: string, current: boolean) {
    if (current) this.#scoped.set(ref, this.#owner.searchLayout?.(ref));
    else this.#scoped.delete(ref);
    if (current) this.#pending.delete(ref);
    return current;
  }

  #goOnWithout(ref: string, written: Promise<boolean>, retryLater: () => void) {
    if (!this.#behindStart.size)
      this.#logger.info("Search indexes are written on behind the start; until that is done a search finds less");
    this.#behindStart.add(ref);
    void written
      .catch((error: unknown) => {
        retryLater();
        this.#logger.warn(
          `Writing the search index of ${ref} stopped and is tried again: ${error instanceof Error ? error.message : error}`,
        );
      })
      .then(() => {
        this.#behindStart.delete(ref);
        if (!this.#behindStart.size && !this.#pending.size && !this.#isClosed)
          this.#logger.info("The search indexes written behind the start are whole");
      });
    return false;
  }

  /** Null for a model no search reads, whose triggers are taken away. */
  async #planOf(constant: ConstantModel, database: DatabaseModel): Promise<RefPlan | null> {
    const ref = database.refName;
    const paths = this.#scopePaths.get(ref) ?? [];
    const next = this.#enabled ? this.#engine.columns(constant, database, "NEW", paths) : null;
    const columns = next && this.#engine.columns(constant, database, "NEW", paths, true);
    if (!columns) {
      await this.#clearRefHash(ref);
      await this.#engine.dropModelTriggers(ref);
      return null;
    }
    const triggers = this.#engine.modelTriggers(ref, next, this.#engine.columns(constant, database, "OLD", paths));
    // Hashing the trigger SQL, not just the columns, lets a changed trigger template invalidate it.
    return { ref, columns, triggers, hash: await descriptorHash(triggers) };
  }

  //? The triggers are looked at too: 4.0.0 leaves this hash standing while it puts its own there, or takes them away.
  async #isWritten({ ref, triggers, hash }: RefPlan) {
    const isWritten = (await this.#owner.getMeta(`${REF_META_PREFIX}${ref}`)) === hash;
    return isWritten && (await this.#engine.holdsModelTriggers(ref, triggers));
  }

  async #write(plan: RefPlan, constant: ConstantModel, database: DatabaseModel) {
    return await this.#inTurn(async () => {
      if (await this.#isWritten(plan)) return this.#note(plan.ref, true);
      if (this.#isClosed) return false;
      const { ref, columns, triggers, hash } = plan;
      this.#note(ref, false);
      if (!(await this.#claimLock(ref))) {
        // The claim holder rebuilds the whole table, so the triggers stay; `retryPending` returns once it clears.
        this.#pending.set(ref, [constant, database]);
        this.#logger.warn(`Search index for ${ref} is held by another process; will retry`);
        return false;
      }
      try {
        await this.#clearRefHash(ref);
        // Safe to replace now: the backfill re-reads the model table, catching a write that slips through the window.
        await this.#engine.createModelTriggers(ref, triggers);
        const reconciled = await StatementProbe.unplanned(
          async () => await this.reconcileRef(ref, columns, () => this.#renewLock(ref)),
        );
        // Only a completed pass writes the hash, or a half-written mirror stays wrong until the descriptor changes.
        if (reconciled) await this.#owner.setMeta(`${REF_META_PREFIX}${ref}`, hash);
        else this.#pending.set(ref, [constant, database]);
        return this.#note(ref, reconciled);
      } finally {
        await this.#releaseLock(ref);
      }
    });
  }

  async #inTurn(write: () => Promise<boolean>) {
    //? What holds the lane may wait for the transaction this caller is in.
    if (this.#owner.transactionKey?.()) return await write();
    const turn = this.#lane.then(async () => {
      const from = performance.now();
      const timer = setTimeout(() => this.#startWaited.resolve(null), Math.max(0, this.#startWaitMs));
      try {
        return await write();
      } finally {
        clearTimeout(timer);
        this.#startWaitMs -= performance.now() - from;
      }
    });
    this.#lane = turn.catch(() => false);
    return await turn;
  }

  /** Stops a backfill after its step; the next start goes on with it. Call before closing the database. */
  async close() {
    this.#isClosed = true;
    this.#closed.resolve();
    await this.#lane;
  }

  /** Returns how many held refs are still outstanding. */
  async retryPending() {
    for (const [ref, [constant, database]] of [...this.#pending]) {
      if (await this.#ensureWhole(constant, database)) this.#logger.info(`Search index for ${ref} is current again`);
    }
    return this.#pending.size;
  }

  /**
   * Writes every live row over what the mirror holds and takes out what no longer belongs, a stretch of ids at a time,
   * so a search finds the rows all the while and no write waits for more than a stretch. A row that reads as before is
   * left alone. `onChunk` reports whether this process still holds the claim; returns whether the whole table was
   * covered.
   */
  async reconcileRef(ref: string, columns: SearchColumns, onChunk?: () => Promise<boolean>) {
    const conn = this.#owner.getConnection();
    let cursor = "";
    for (let seen = 0; ;) {
      const { page } = this.#pace;
      const rows = await conn
        .prepare(
          `SELECT "id", ${this.#engine.rowSize} AS "size" FROM ${quoteIdent(ref)} WHERE "removedAt" IS NULL AND "id" > ? ORDER BY "id" LIMIT ${page}`,
        )
        .all<{ id: string; size: number }>(cursor);
      const sizes = rows.map(({ size }) => Number(size));
      const isLast = rows.length < page;
      let at = 0;
      do {
        const next = at + this.#pace.next(sizes, at);
        const upTo = isLast && next === rows.length ? null : rows[next - 1].id;
        const from = performance.now();
        await this.#writeStretch(ref, columns, cursor, upTo);
        await this.#rest(this.#pace.took(performance.now() - from, sizes.slice(at, next)));
        cursor = upTo ?? cursor;
        at = next;
        if (this.#isClosed && upTo !== null) return false;
      } while (at < rows.length);
      seen += rows.length;
      if (isLast) {
        if (seen >= ANALYZED_ROWS) await this.#engine.analyze?.();
        return true;
      }
      if (onChunk && !(await onChunk())) {
        this.#logger.warn(`Search backfill for ${ref} stopped: another process took the claim over`);
        return false;
      }
    }
  }

  async #writeStretch(ref: string, columns: SearchColumns, after: string, upTo: string | null) {
    const conn = this.#owner.getConnection();
    const isWithin = (id: string) => (upTo === null ? `${id} > ?` : `${id} > ? AND ${id} <= ?`);
    const bounds = upTo === null ? [after] : [after, upTo];
    //? Before the write, not after it: a row that comes back to life meanwhile is put in again by the write.
    await conn.execute(
      `DELETE FROM ${quoteIdent(DOC_TABLE)} WHERE "ref" = ? AND ${isWithin('"refId"')} AND NOT EXISTS (
         SELECT 1 FROM ${quoteIdent(ref)} AS "live" WHERE "live"."id" = "refId" AND "live"."removedAt" IS NULL)`,
      [ref, ...bounds],
    );
    await conn.execute(
      `INSERT INTO ${quoteIdent(DOC_TABLE)}("ref", "refId", ${SearchMirror.docColumns(columns)})
       SELECT '${ref}', NEW."id", ${SearchMirror.columnList(columns)}
       FROM ${quoteIdent(ref)} AS NEW
       WHERE NEW."removedAt" IS NULL AND ${isWithin('NEW."id"')} ${this.#engine.backfillLock}
       ${SearchMirror.upsertTail(columns)} WHERE ${SearchMirror.outdated(columns)}`,
      bounds,
    );
    await this.#engine.indexRows?.(ref, after, upTo);
  }

  async #rest(ms: number) {
    if (ms && !this.#isClosed && !this.#owner.transactionKey?.())
      await Promise.race([Bun.sleep(ms), this.#closed.promise]);
  }

  /** Returns whether this process was the one that merged. */
  async optimize() {
    if (!this.#enabled || !this.#engine.merges) return false;
    // The scheduler's lock is per-process, so without a shared claim every process on one database merges at once.
    if (!(await this.#claimLock(OPTIMIZE_LOCK_REF))) return false;
    try {
      await this.#engine.merge();
      return true;
    } catch (error) {
      // Maintenance only: losing a run costs nothing, and throwing would kill the cron for the process lifetime.
      this.#logger.warn(`Search index merge failed: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    } finally {
      await this.#releaseLock(OPTIMIZE_LOCK_REF);
    }
  }

  /** Pair with `resume`. The hash is cleared here too: a process dying mid-import must not skip the backfill. */
  async suspend(database: DatabaseModel) {
    this.#scoped.delete(database.refName);
    await this.#owner.setMeta(`${REF_META_PREFIX}${database.refName}`, "");
    await this.#engine.dropModelTriggers(database.refName);
  }

  /** Returns whether the mirror is current again; `false` means another process holds the rebuild. */
  async resume(constant: ConstantModel, database: DatabaseModel) {
    await this.#owner.setMeta(`${REF_META_PREFIX}${database.refName}`, "");
    return await this.#ensureWhole(constant, database);
  }

  /**
   * The subquery `q.search()` joins; null when the text holds nothing to match, which matches no row. `within` is the
   * whole query the search is part of: what it holds a scope field to is read apart from every other row.
   */
  join(query: Omit<SearchQuery, "scopes">, within?: DocumentQuery) {
    // No stored word holds a NUL, fts5 reads one as the end of the expression and Postgres takes none.
    const text = query.text.replaceAll("\0", " ");
    if (text.length > this.#maxLength || text.split(/\s+/).filter(Boolean).length > this.#maxTerms)
      throw new Err.BadRequest("base.error.invalidArgument", {
        name: "search",
        expected: `at most ${this.#maxTerms} words and ${this.#maxLength} characters`,
      });
    const isWhole = this.#scoped.has(query.ref) && this.#isOwnLayout(query.ref);
    return this.#engine.join({ ...query, text, scopes: isWhole ? this.#scopesOf(query.ref, within) : [], isWhole });
  }

  // A model with no scope field is one scope of its own, told apart by the empty value.
  #scopesOf(ref: string, within: DocumentQuery | undefined) {
    const paths = this.#scopePaths.get(ref) ?? [];
    return paths.length ? SearchScope.valuesOf(within, paths) : [[""]];
  }

  //? Another release that starts on this file puts its own index there, which may lack the scope or name other fields.
  //? Taking it back here would have two running releases rebuild over each other, so that waits for the next start.
  #isOwnLayout(ref: string) {
    if (this.#owner.searchLayout?.(ref) === this.#scoped.get(ref)) return true;
    this.#scoped.delete(ref);
    this.#logger.warn(
      `Another release changed the search index of ${ref}: until the next start a search reads it whole`,
    );
    return false;
  }

  //? Before the triggers change: a release that comes back would find its own hash and take this mirror for its own.
  async #clearRefHash(ref: string) {
    const key = `${REF_META_PREFIX}${ref}`;
    if (await this.#owner.getMeta(key)) await this.#owner.setMeta(key, "");
  }

  async #clearRefHashes() {
    await this.#owner.getConnection().execute(`DELETE FROM "_akan_meta" WHERE "key" LIKE '${REF_META_PREFIX}%'`);
  }

  /**
   * One conditional upsert, not read-then-write in `transaction()`: its AsyncLocalStorage nesting check would open a
   * second `BEGIN IMMEDIATE` from an unrelated context. The token is epoch ms, past a 32-bit integer.
   */
  async #claimLock(ref: string) {
    const now = Date.now();
    const token = String(now);
    const claimed = await this.#owner
      .getConnection()
      .prepare(
        `INSERT INTO "_akan_meta" ("key", "value", "updatedAt") VALUES (?, ?, ?)
         ON CONFLICT("key") DO UPDATE SET "value" = ?, "updatedAt" = ?
         WHERE CAST("_akan_meta"."value" AS BIGINT) < ?
         RETURNING "value"`,
      )
      .get<{ value: string }>(`${LOCK_META_PREFIX}${ref}`, token, now, token, now, now - LOCK_TTL_MS);
    if (!claimed) return false;
    this.#claims.set(ref, token);
    return true;
  }

  /** Renew and release match the stored token, or a process stalled past the TTL would steal back a replaced claim. */
  async #renewLock(ref: string) {
    const held = this.#claims.get(ref);
    if (!held) return false;
    const now = Date.now();
    const token = String(now);
    const renewed = await this.#owner
      .getConnection()
      .prepare(`UPDATE "_akan_meta" SET "value" = ?, "updatedAt" = ? WHERE "key" = ? AND "value" = ? RETURNING "value"`)
      .get<{ value: string }>(token, now, `${LOCK_META_PREFIX}${ref}`, held);
    if (!renewed) {
      this.#claims.delete(ref);
      return false;
    }
    this.#claims.set(ref, token);
    return true;
  }

  async #releaseLock(ref: string) {
    const held = this.#claims.get(ref);
    if (!held) return;
    this.#claims.delete(ref);
    await this.#owner
      .getConnection()
      .execute(`DELETE FROM "_akan_meta" WHERE "key" = ? AND "value" = ?`, [`${LOCK_META_PREFIX}${ref}`, held]);
  }
}
