import { AsyncLocalStorage } from "node:async_hooks";
import { Logger } from "akanjs/common";
import type { ConstantModel } from "akanjs/constant";
import { Err } from "akanjs/dictionary";
import type { DatabaseModel, DocumentQuery } from "akanjs/document";
import { DatabaseUnavailableError } from "../databaseUnavailableError";
import { DocumentStoreError } from "../documentStoreError";
import { SqliteFailure } from "./sql/driver/sqliteFailure";
import { BackfillPace } from "./sql/search/backfillPace";
import { Fts5SearchEngine } from "./sql/search/fts5";
import { SearchMirror } from "./sql/search/mirror";
import { SearchScope } from "./sql/search/scope";
import {
  DOC_TABLE,
  type IndexReplacement,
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

const SCHEMA_META_KEY = "search:schema";
const DISABLED_META_KEY = "search:disabled";
const LOCK_META_PREFIX = "search:lock:";
// The claim of a process that died counts for this long; a live backfill renews its own after every step.
const CLAIM_TTL_MS = 30_000;
const LOOK_MS = 3000;
const RETRY_MS = 60_000;
const MOST_REFUSALS = 3;
// One long statement, in which nothing is renewed.
const OPTIMIZE_TTL_MS = 10 * 60_000;
const ANALYZED_ROWS = 5000;
const START_WAIT_MS = 3000;
const OPTIMIZE_LOCK_REF = "__optimize";
const REPLACE_LOCK_REF = "__replace";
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
  readonly #claims = new Map<string, string>();
  // Refs another process holds, or whose backfill failed: nothing else would return to them.
  readonly #pending = new Map<string, { model: SearchedModel; notBefore: number }>();
  readonly #outsideTransactions = AsyncLocalStorage.snapshot();
  #watch: Promise<void> | null = null;
  /** The descriptor of the index that is still filled beside the one searches read. */
  #replacedBy: string | null = null;
  /** Whether searches read the index of an earlier release or setting, which every write keeps whole. */
  #keepsEarlier = false;
  #askedAt = 0;
  #refusals = 0;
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
    await this.#takeLeftOver(hash);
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
    // One locked turn reads and writes the hash (SQLite's write transaction spans processes): only the first rebuilds.
    const room = await this.#withSchemaLock(ensure);
    if (!room) return;
    this.#keepsEarlier = true;
    const [needed, kept, free, spare] = [room.needed, room.reserved, room.free, room.spare].map(
      (size) => `${Math.ceil(size / 1024 ** 2)} MB`,
    );
    if (!(await this.#engine.replacement?.isOpen())) {
      this.#logger.warn(
        `The new search index is not written: it needs up to ${needed} beside the one in place and leaves ${kept} for everything else, but the disk of the database has ${free} free${room.spare ? ` and the file ${spare} of its own` : ""}. Searches go on with the one in place; the next start looks again`,
      );
      return;
    }
    this.#logger.info(
      room.needed
        ? `A new search index is written beside the one in place, which searches read until the new one is whole. It takes up to ${needed} of the disk`
        : "The new search index of an earlier start is written on beside the one in place, which searches read until it is whole",
    );
    this.#replacedBy = hash;
    this.#askedAt = performance.now();
    this.#keepLooking();
  }

  /** Puts in place what an earlier run left whole. No gateway waits for the answers of a server that starts. */
  async #takeLeftOver(hash: string) {
    const { replacement } = this.#engine;
    const begun = await replacement?.wholeFor(hash);
    if (!replacement || !begun) return;
    try {
      await this.#withSchemaLock(async () => {
        if ((await replacement.begunFor(hash)) !== begun) return;
        await replacement.takePlace();
        await this.#owner.setMeta(SCHEMA_META_KEY, hash);
      });
      this.#logger.info("The new search index of an earlier start is in place");
    } catch (error) {
      this.#logger.warn(
        `The new search index of an earlier start is tried again later: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  async #withSchemaLock<T>(run: () => Promise<T>) {
    const owner = this.#owner;
    if (owner.lockSchema) return await owner.lockSchema(run);
    return await (owner.transaction ? owner.transaction(run) : run());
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
      if (!(await this.#giveRoomBack(error))) throw error;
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
      if (!(await this.#renewLock(ref)) && !(await this.#claimLock(ref))) {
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
          async () => await this.reconcileRef(ref, columns, () => this.#renewLock(ref)),
        );
        // Only a completed pass writes the hash, or a half-written mirror stays wrong until the descriptor changes.
        if (reconciled) await this.#owner.setMeta(`${REF_META_PREFIX}${ref}`, hash);
        else this.#putOff(model);
        return await this.#note(ref, reconciled);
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
        return await (this.#owner.patiently?.(this.#closing.signal, write) ?? write());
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
    while ((this.#pending.size || this.#replacedBy) && !this.#isClosed) {
      await Promise.race([Bun.sleep(LOOK_MS), this.#closed.promise]);
      for (const [ref, { model, notBefore }] of [...this.#pending]) {
        if (this.#isClosed) break;
        if (performance.now() < notBefore) continue;
        try {
          if (!(await this.#isClaimedElsewhere(ref))) await this.#ensureWhole(...model);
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
      if (this.#isClosed) return;
      const why = error instanceof Error ? error.message : String(error);
      //? Only a lock or a disk changes by itself, and each try drops the whole index in place before that is taken back.
      if (!DatabaseUnavailableError.is(error) && ++this.#refusals >= MOST_REFUSALS)
        await this.#giveUp(`It could not be put in place (${why})`);
      else {
        this.#logger.warn(`The new search index is tried again: ${why}`);
        await this.#giveRoomBack(error);
      }
    }
  }

  /** Has the new index take the place of the one searches read, once no process writes a ref into it any more. */
  async #replace() {
    const hash = this.#replacedBy;
    const { replacement } = this.#engine;
    if (!hash || !replacement) return;
    const isInPlace = await this.#inTurn(async () => {
      const begun = await replacement.begunFor(hash);
      if (!begun) return true;
      if (this.#isClosed || this.#pending.size || (await this.#isAnyClaimed())) return false;
      if (!(await this.#renewLock(REPLACE_LOCK_REF)) && !(await this.#claimLock(REPLACE_LOCK_REF))) return false;
      try {
        if (!(await StatementProbe.unplanned(async () => await this.#copyRest(replacement)))) return false;
        //? Before the drop: a server that is restarted in the middle of it would come back to it again and again.
        await replacement.noteWhole(begun);
        if (!(await StatementProbe.unplanned(async () => await this.#readAhead(replacement)))) return false;
        return await this.#withSchemaLock(async () => {
          //? A start with another setting begins it anew meanwhile, and that one lacks what was copied before.
          if ((await replacement.begunFor(hash)) !== begun) return false;
          await replacement.takePlace();
          await this.#owner.setMeta(SCHEMA_META_KEY, hash);
          return true;
        });
      } catch (error) {
        //? Another server put it in place after the look above, or a start began it anew.
        const held = await replacement.begunFor(hash);
        if (held === begun) throw error;
        return !held;
      } finally {
        await this.#releaseLock(REPLACE_LOCK_REF);
      }
    });
    if (!isInPlace) return;
    this.#replacedBy = null;
    this.#keepsEarlier = (await this.#owner.getMeta(SCHEMA_META_KEY)) !== hash;
    if (!this.#keepsEarlier) this.#logger.info("The new search index is whole and in place");
    for (const model of this.#models.values()) {
      const plan = await this.#planOf(...model);
      if (plan) await this.#note(plan.ref, await this.#isWritten(plan));
    }
  }

  /** Returns whether to put the new index in place now. Without the reading that only holds the server for longer. */
  async #readAhead(replacement: IndexReplacement) {
    const large = await replacement.oversize().catch(() => null);
    if (large) {
      this.#replacedBy = null;
      const [size, most] = [large.size, large.most].map((bytes) => `${Math.ceil(bytes / 1024 ** 2)} MB`);
      this.#logger.info(
        `The new search index is whole. The one in place, "${large.table}", has about ${size}, and a server that answers takes away ${most} at most: the next start does that and frees the room. Until then searches go on with it and find every row`,
      );
      return false;
    }
    const isWanted = () => !this.#isClosed && !!this.#replacedBy;
    await replacement
      .readAhead(async (ms) => {
        await this.#rest(ms);
        return isWanted() && (await this.#renewLock(REPLACE_LOCK_REF));
      })
      .catch((error: unknown) => {
        this.#logger.verbose(`The search index in place was not read ahead: ${error}`);
      });
    return isWanted();
  }

  /** Indexes what no ref brought into the new index: rows of a model this app no longer has, or that read as before. */
  async #copyRest(replacement: IndexReplacement) {
    for (let after = 0; ;) {
      const rest = await replacement.lacking(after, Math.min(this.#pace.page, this.#engine.sizesAtOnce));
      if (!rest) return true;
      const sizes = rest.rows.map(({ size }) => Number(size));
      for (let at = 0; at < rest.rows.length;) {
        const next = at + this.#pace.next(sizes, at);
        const from = performance.now();
        await replacement.copy(rest.rows[at].fid, rest.rows[next - 1].fid);
        await this.#rest(this.#pace.took(performance.now() - from, sizes.slice(at, next)));
        at = next;
        if (this.#isClosed || !this.#replacedBy || !(await this.#renewLock(REPLACE_LOCK_REF))) return false;
      }
      after = rest.upTo;
    }
  }

  /** Takes the new index away where it leaves others too little to write: the one in place is whole all the while. */
  async #giveRoomBack(error?: unknown) {
    const { replacement } = this.#engine;
    if (!this.#replacedBy || !replacement) return false;
    const isShort = error ? SqliteFailure.isFull(error) : await replacement.isCramped();
    return isShort && (await this.#giveUp("The disk is nearly full"));
  }

  async #giveUp(why: string) {
    //? On a disk without a single page left this is refused as well: the step after the next failure comes back to it.
    const isGiven = await this.#withSchemaLock(async () => await this.#engine.replacement?.drop()).then(
      () => true,
      () => false,
    );
    if (!isGiven) return false;
    this.#replacedBy = null;
    this.#logger.warn(
      `${why}, so the new search index is given up. Searches go on with the one in place; the next start looks again`,
    );
    return true;
  }

  async #failed(model: SearchedModel, error: unknown) {
    if (this.#isClosed) return;
    this.#putOff(model, RETRY_MS);
    this.#logger.warn(
      `Writing the search index of ${model[1].refName} stopped and is tried again: ${error instanceof Error ? error.message : error}`,
    );
    await this.#giveRoomBack(error);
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
        await this.#rest(this.#pace.took(performance.now() - from, sizes.slice(at, next)));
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

  async #rest(ms: number) {
    await this.#giveRoomBack();
    if (ms && !this.#isClosed && !this.#owner.transactionKey?.())
      await Promise.race([Bun.sleep(ms), this.#closed.promise]);
  }

  /** Returns whether this process was the one that merged. */
  async optimize() {
    if (!this.#enabled || !this.#engine.merges) return false;
    // The scheduler's lock is per-process, so without a shared claim every process on one database merges at once.
    if (!(await this.#claimLock(OPTIMIZE_LOCK_REF, OPTIMIZE_TTL_MS))) return false;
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

  /**
   * One conditional upsert, not read-then-write in `transaction()`: its AsyncLocalStorage nesting check would open a
   * second `BEGIN IMMEDIATE` from an unrelated context. The token is epoch ms, past a 32-bit integer.
   */
  async #claimLock(ref: string, ttlMs = CLAIM_TTL_MS) {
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
      .get<{ value: string }>(`${LOCK_META_PREFIX}${ref}`, token, now, token, now, now - ttlMs);
    if (!claimed) return false;
    this.#claims.set(ref, token);
    return true;
  }

  async #isAnyClaimed() {
    const row = await this.#owner
      .getConnection()
      .prepare(
        `SELECT 1 FROM "_akan_meta" WHERE "key" LIKE '${LOCK_META_PREFIX}%' AND "key" NOT IN (?, ?) AND CAST("value" AS BIGINT) >= ?`,
      )
      .get(
        `${LOCK_META_PREFIX}${REPLACE_LOCK_REF}`,
        `${LOCK_META_PREFIX}${OPTIMIZE_LOCK_REF}`,
        Date.now() - CLAIM_TTL_MS,
      );
    return !!row;
  }

  async #isClaimedElsewhere(ref: string) {
    const token = await this.#owner.getMeta(`${LOCK_META_PREFIX}${ref}`);
    return !!token && token !== this.#claims.get(ref) && Number(token) >= Date.now() - CLAIM_TTL_MS;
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
    try {
      await this.#owner
        .getConnection()
        .execute(`DELETE FROM "_akan_meta" WHERE "key" = ? AND "value" = ?`, [`${LOCK_META_PREFIX}${ref}`, held]);
      this.#claims.delete(ref);
    } catch (error) {
      //? A stop does not wait for another process's lock: a claim that is not renewed ends by itself.
      if (!this.#isClosed) throw error;
    }
  }
}
