import { AsyncLocalStorage } from "node:async_hooks";
import { Logger } from "akanjs/common";
import type { ConstantModel } from "akanjs/constant";
import { Err } from "akanjs/dictionary";
import type { DatabaseModel, DocumentQuery } from "akanjs/document";
import { DocumentStoreError } from "../documentStoreError";
import { BackfillPace } from "./sql/search/backfillPace";
import { Fts5SearchEngine } from "./sql/search/fts5";
import { SearchMirror } from "./sql/search/mirror";
import { SearchScope } from "./sql/search/scope";
import { OPTIMIZE_LOCK_REF, SearchLocks } from "./sql/search/searchLocks";
import { SCHEMA_META_KEY, SearchSwap } from "./sql/search/searchSwap";
import {
  DOC_TABLE,
  type ModelTriggers,
  REF_META_PREFIX,
  type RowIndexer,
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

const DISABLED_META_KEY = "search:disabled";
const LOOK_MS = 3000;
const RETRY_MS = 60_000;
// One long statement, in which nothing is renewed.
const OPTIMIZE_TTL_MS = 10 * 60_000;
const ANALYZED_ROWS = 5000;
const START_WAIT_MS = 3000;
export const OPTIMIZE_CRON_KEY = "searchIndexOptimize";
// Off-peak and not on the hour, so it does not pile onto every other cron in the fleet.
export const OPTIMIZE_CRON = "17 4 * * *";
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

type SearchedModel = [ConstantModel, DatabaseModel];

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
  readonly #locks: SearchLocks;
  readonly #swap: SearchSwap;
  // Refs another process holds, or whose backfill failed: nothing else would return to them.
  readonly #pending = new Map<string, { model: SearchedModel; notBefore: number }>();
  readonly #outsideTransactions = AsyncLocalStorage.snapshot();
  #watch: Promise<void> | null = null;
  /** Whether searches read the index of an earlier release or setting, which every write keeps whole. */
  #keepsEarlier = false;
  #askedAt = 0;
  readonly #models = new Map<string, SearchedModel>();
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
  readonly #closing = new AbortController();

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
    const isClosed = () => this.#isClosed;
    this.#locks = new SearchLocks(owner, isClosed);
    this.#swap = new SearchSwap({
      owner,
      engine,
      locks: this.#locks,
      pace: this.#pace,
      logger: this.#logger,
      isClosed,
      closed: this.#closed.promise,
    });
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
    await this.#swap.takeLeftOver(hash);
    const ensure = async () => {
      if (await this.#owner.getMeta(DISABLED_META_KEY)) {
        await this.#clearRefHashes();
        await this.#owner.getConnection().execute(`DELETE FROM "_akan_meta" WHERE "key" = ?`, [DISABLED_META_KEY]);
        this.#logger.info("Search index re-enabled; every ref will be reconciled");
      }
      const current = (await this.#owner.getMeta(SCHEMA_META_KEY)) === hash;
      const { gained, room } = await this.#engine.ensureSchema(current, hash);
      if (gained.length) {
        await this.#clearRefHashes();
        this.#logger.info(`Search mirror gained ${gained.join(", ")}; every ref will be reconciled`);
      }
      if (!current && !room) await this.#owner.setMeta(SCHEMA_META_KEY, hash);
      return room;
    };
    await this.#engine.prepare?.();
    // One locked turn reads and writes the hash (SQLite's write transaction spans processes): only the first rebuilds.
    const room = await this.#locks.schema(ensure);
    if (!room) return;
    this.#keepsEarlier = true;
    if (!(await this.#swap.begin(hash, room))) return;
    this.#askedAt = performance.now();
    this.#keepLooking();
  }

  /**
   * Returns whether this ref's mirror is now current. `false` means it is still being written, by another process or
   * behind this start, which waits a few seconds and no longer. `scopePaths` are the fields a search is narrowed by;
   * left out, those of the last call stand.
   */
  async ensureRef(constant: ConstantModel, database: DatabaseModel, scopePaths?: readonly string[]) {
    this.#askedAt = performance.now();
    if (scopePaths) this.#scopePaths.set(database.refName, scopePaths);
    const plan = await this.#planOf(constant, database);
    if (plan) this.#models.set(plan.ref, [constant, database]);
    if (!plan || (await this.#isWritten(plan))) return await this.#note(database.refName, true);
    const written = this.#write(plan, [constant, database]).catch(async (error: unknown) => {
      if (!(await this.#swap.giveRoomBack(error))) throw error;
      return await this.#write(plan, [constant, database]);
    });
    //? In a transaction the caller's own table may not be there for anyone else yet, and nothing outlasts it.
    if (this.#owner.transactionKey?.()) return await written;
    const inTime = await Promise.race([written, this.#startWaited.promise]);
    return inTime ?? this.#goOnWithout([constant, database], written);
  }

  /** `ensureRef` for a caller that waits for all of it. */
  async #ensureWhole(constant: ConstantModel, database: DatabaseModel) {
    const plan = await this.#planOf(constant, database);
    if (!plan || (await this.#isWritten(plan))) return await this.#note(database.refName, true);
    return await this.#write(plan, [constant, database]);
  }

  async #note(ref: string, current: boolean) {
    const layout = this.#owner.searchLayout?.(ref);
    if (current && (await this.#engine.holdsScope())) this.#scoped.set(ref, layout);
    else this.#scoped.delete(ref);
    if (current && this.#pending.delete(ref)) this.#logger.info(`Search index for ${ref} is current again`);
    return current;
  }

  #goOnWithout(model: SearchedModel, written: Promise<boolean>) {
    const ref = model[1].refName;
    if (!this.#behindStart.size && !this.#keepsEarlier)
      this.#logger.info("Search indexes are written on behind the start; until that is done a search finds less");
    this.#behindStart.add(ref);
    void written
      .catch(async (error: unknown) => {
        await this.#failed(model, error);
      })
      .then(() => {
        this.#behindStart.delete(ref);
        if (!this.#behindStart.size && !this.#pending.size && !this.#keepsEarlier && !this.#isClosed)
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

  async #write(plan: RefPlan, model: SearchedModel) {
    return await this.#inTurn(async () => {
      if (await this.#isWritten(plan)) return await this.#note(plan.ref, true);
      if (this.#isClosed) return false;
      const { ref, columns, triggers, hash } = plan;
      await this.#note(ref, false);
      //? A backfill that stopped at a locked database could not give its claim back either.
      if (!(await this.#locks.renew(ref)) && !(await this.#locks.claim(ref))) {
        // The claim holder rebuilds the whole table, so the triggers stay.
        this.#logger.warn(`Search index for ${ref} is held by another process; will retry`);
        this.#putOff(model);
        return false;
      }
      try {
        await this.#clearRefHash(ref);
        // Safe to replace now: the backfill re-reads the model table, catching a write that slips through the window.
        await this.#engine.createModelTriggers(ref, triggers);
        const reconciled = await StatementProbe.unplanned(
          async () => await this.reconcileRef(ref, columns, () => this.#locks.renew(ref)),
        );
        // Only a completed pass writes the hash, or a half-written mirror stays wrong until the descriptor changes.
        if (reconciled) await this.#owner.setMeta(`${REF_META_PREFIX}${ref}`, hash);
        else this.#putOff(model);
        return await this.#note(ref, reconciled);
      } finally {
        await this.#locks.release(ref);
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
        return await (this.#owner.searchFile?.patiently(this.#closing.signal, write) ?? write());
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
    this.#closing.abort();
    await this.#lane;
    await this.#watch;
  }

  /** Returns how many refs are still outstanding. */
  async retryPending() {
    for (const { model } of [...this.#pending.values()]) await this.#ensureWhole(...model);
    await this.#changeOver();
    return this.#pending.size;
  }

  /** Has a ref written later: once the claim another process holds on it ends, or a while after a failure. */
  #putOff(model: SearchedModel, waitMs = 0) {
    this.#pending.set(model[1].refName, { model, notBefore: performance.now() + waitMs });
    this.#keepLooking();
  }

  #keepLooking() {
    if (!this.#isClosed) this.#watch ??= this.#outsideTransactions(() => this.#watchPending());
  }

  //? Not by the scheduler: of the processes that share a cache it gives an interval to one, and each has refs of its own.
  async #watchPending() {
    while ((this.#pending.size || this.#swap.hash) && !this.#isClosed) {
      await Promise.race([Bun.sleep(LOOK_MS), this.#closed.promise]);
      for (const [ref, { model, notBefore }] of [...this.#pending]) {
        if (this.#isClosed) break;
        if (performance.now() < notBefore) continue;
        try {
          if (!(await this.#locks.isClaimedElsewhere(ref))) await this.#ensureWhole(...model);
        } catch (error) {
          await this.#failed(model, error);
        }
      }
      //? A start asks for one ref after another, and one that comes later is written again for its scope.
      if (performance.now() - this.#askedAt >= LOOK_MS) await this.#changeOver();
    }
    this.#watch = null;
  }

  async #changeOver() {
    try {
      await this.#replace();
    } catch (error) {
      this.#askedAt = performance.now() + RETRY_MS;
      if (!this.#isClosed) await this.#swap.refused(error);
    }
  }

  /** Has the new index take the place of the one searches read, once no process writes a ref into it any more. */
  async #replace() {
    const { hash } = this.#swap;
    if (!hash) return;
    if (!(await this.#inTurn(async () => await this.#swap.run(hash, () => !this.#pending.size)))) return;
    this.#keepsEarlier = (await this.#owner.getMeta(SCHEMA_META_KEY)) !== hash;
    if (!this.#keepsEarlier) this.#logger.info("The new search index is whole and in place");
    for (const model of this.#models.values()) {
      const plan = await this.#planOf(...model);
      if (plan) await this.#note(plan.ref, await this.#isWritten(plan));
    }
  }

  async #failed(model: SearchedModel, error: unknown) {
    if (this.#isClosed) return;
    this.#putOff(model, RETRY_MS);
    this.#logger.warn(
      `Writing the search index of ${model[1].refName} stopped and is tried again: ${error instanceof Error ? error.message : error}`,
    );
    await this.#swap.giveRoomBack(error);
  }

  /**
   * Writes every live row over what the mirror holds and takes out what no longer belongs, a stretch of ids at a time,
   * so a search finds the rows all the while and no write waits for more than a stretch. A row that reads as before is
   * left alone. `onStep` reports whether this process still holds the claim; returns whether the whole table was
   * covered.
   */
  async reconcileRef(ref: string, columns: SearchColumns, onStep?: () => Promise<boolean>) {
    const conn = this.#owner.getConnection();
    const { unindexed } = this.#engine;
    let cursor = "";
    for (let seen = 0; ;) {
      const page = Math.min(this.#pace.page, this.#engine.sizesAtOnce);
      const rows = await conn
        .prepare(
          `SELECT "id", ${this.#engine.rowSize} AS "size" FROM ${quoteIdent(ref)} WHERE ${unindexed}"removedAt" IS NULL AND "id" > ? ORDER BY "id" LIMIT ${page}`,
        )
        .all<{ id: string; size: number }>(cursor);
      const sizes = rows.map(({ size }) => Number(size));
      const isLast = rows.length < page;
      let at = 0;
      do {
        const next = at + this.#pace.next(sizes, at);
        const upTo = isLast && next === rows.length ? null : rows[next - 1].id;
        //? Before the clock: a question waits for other requests, and the pace would take that for a slow step.
        const index = await this.#engine.rowIndexer?.();
        const from = performance.now();
        await this.#writeStretch(ref, columns, [cursor, upTo], index);
        await this.#swap.rest(this.#pace.took(performance.now() - from, sizes.slice(at, next)));
        cursor = upTo ?? cursor;
        at = next;
        if (upTo === null) break;
        if (this.#isClosed) return false;
        if (onStep && !(await onStep())) {
          this.#logger.warn(`Search backfill for ${ref} stopped: another process took the claim over`);
          return false;
        }
      } while (at < rows.length);
      seen += rows.length;
      if (isLast) {
        if (seen >= ANALYZED_ROWS) await this.#engine.analyze?.();
        return true;
      }
    }
  }

  async #writeStretch(
    ref: string,
    columns: SearchColumns,
    [after, upTo]: [after: string, upTo: string | null],
    index?: RowIndexer,
  ) {
    const conn = this.#owner.getConnection();
    const { unindexed } = this.#engine;
    const isWithin = (id: string) => (upTo === null ? `${id} > ?` : `${id} > ? AND ${id} <= ?`);
    const bounds = upTo === null ? [after] : [after, upTo];
    //? Before the write, not after it: a row that comes back to life meanwhile is put in again by the write.
    await conn.execute(
      `DELETE FROM ${quoteIdent(DOC_TABLE)} WHERE "ref" = ? AND ${isWithin('"refId"')} AND NOT EXISTS (
         SELECT 1 FROM ${quoteIdent(ref)} AS "live" WHERE "live"."id" = "refId" AND ${unindexed}"live"."removedAt" IS NULL)`,
      [ref, ...bounds],
    );
    await conn.execute(
      `INSERT INTO ${quoteIdent(DOC_TABLE)}("ref", "refId", ${SearchMirror.docColumns(columns)})
       SELECT '${ref}', NEW."id", ${SearchMirror.columnList(columns)}
       FROM ${quoteIdent(ref)} AS NEW
       WHERE ${unindexed}NEW."removedAt" IS NULL AND ${isWithin('NEW."id"')} ${this.#engine.backfillLock}
       ${SearchMirror.upsertTail(columns)} WHERE ${SearchMirror.outdated(columns)}`,
      bounds,
    );
    await index?.(ref, after, upTo);
  }

  /** Returns whether this process was the one that merged. */
  async optimize() {
    if (!this.#enabled || !this.#engine.merges) return false;
    // The scheduler's lock is per-process, so without a shared claim every process on one database merges at once.
    if (!(await this.#locks.claim(OPTIMIZE_LOCK_REF, OPTIMIZE_TTL_MS))) return false;
    try {
      await this.#engine.merge();
      return true;
    } catch (error) {
      // Maintenance only: losing a run costs nothing, and throwing would kill the cron for the process lifetime.
      this.#logger.warn(`Search index merge failed: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    } finally {
      await this.#locks.release(OPTIMIZE_LOCK_REF);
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

  holds(refs: string[]) {
    return refs.some((ref) => this.#models.has(ref));
  }

  async analyze() {
    await this.#engine.analyze?.();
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
    const isAll = SearchScope.isAll(within, isWhole ? (this.#scopePaths.get(query.ref) ?? []) : []);
    return this.#engine.join({
      ...query,
      text,
      scopes: isWhole ? this.#scopesOf(query.ref, within) : [],
      isWhole,
      isAll,
    });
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
}
