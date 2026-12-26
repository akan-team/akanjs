import type { Logger } from "akanjs/common";
import { DatabaseUnavailableError } from "../../../databaseUnavailableError";
import { SqliteFailure } from "../driver/sqliteFailure";
import { StatementProbe } from "../statementProbe";
import type { BackfillPace } from "./backfillPace";
import { REPLACE_LOCK_REF, type SearchLocks } from "./searchLocks";
import type { IndexReplacement, IndexRoom, SearchEngine, SearchIndexOwner } from "./types";

export const SCHEMA_META_KEY = "search:schema";
const MOST_REFUSALS = 3;

export interface SearchSwapHost {
  owner: SearchIndexOwner;
  engine: SearchEngine;
  locks: SearchLocks;
  pace: BackfillPace;
  logger: Logger;
  isClosed: () => boolean;
  closed: Promise<void>;
}

/** The index that is filled beside the one searches read, from its first row until it takes that one's place. */
export class SearchSwap {
  readonly #owner: SearchIndexOwner;
  readonly #engine: SearchEngine;
  readonly #locks: SearchLocks;
  readonly #pace: BackfillPace;
  readonly #logger: Logger;
  readonly #isClosed: () => boolean;
  readonly #closed: Promise<void>;
  /** The descriptor of the index that is still filled beside the one searches read. */
  #hash: string | null = null;
  #refusals = 0;

  constructor({ owner, engine, locks, pace, logger, isClosed, closed }: SearchSwapHost) {
    this.#owner = owner;
    this.#engine = engine;
    this.#locks = locks;
    this.#pace = pace;
    this.#logger = logger;
    this.#isClosed = isClosed;
    this.#closed = closed;
  }

  get hash() {
    return this.#hash;
  }

  async begin(hash: string, room: IndexRoom) {
    const [needed, kept, free, spare] = [room.needed, room.reserved, room.free, room.spare].map(
      (size) => `${Math.ceil(size / 1024 ** 2)} MB`,
    );
    if (!(await this.#engine.replacement?.isOpen())) {
      this.#logger.warn(
        `The new search index is not written: it needs up to ${needed} beside the one in place and leaves ${kept} for everything else, but the disk of the database has ${free} free${room.spare ? ` and the file ${spare} of its own` : ""}. Searches go on with the one in place; the next start looks again`,
      );
      return false;
    }
    this.#logger.info(
      room.needed
        ? `A new search index is written beside the one in place, which searches read until the new one is whole. It takes up to ${needed} of the disk`
        : "The new search index of an earlier start is written on beside the one in place, which searches read until it is whole",
    );
    this.#hash = hash;
    return true;
  }

  /** Puts in place what an earlier run left whole. No gateway waits for the answers of a server that starts. */
  async takeLeftOver(hash: string) {
    const { replacement } = this.#engine;
    const begun = await replacement?.wholeFor(hash);
    if (!replacement || !begun) return;
    try {
      await this.#locks.schema(async () => {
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

  async run(hash: string, isReady: () => boolean) {
    const { replacement } = this.#engine;
    if (!replacement || !(await this.#replace(replacement, hash, isReady))) return false;
    this.#hash = null;
    return true;
  }

  async #replace(replacement: IndexReplacement, hash: string, isReady: () => boolean) {
    const begun = await replacement.begunFor(hash);
    if (!begun) return true;
    if (this.#isClosed() || !isReady() || (await this.#locks.isAnyClaimed())) return false;
    if (!(await this.#locks.renew(REPLACE_LOCK_REF)) && !(await this.#locks.claim(REPLACE_LOCK_REF))) return false;
    try {
      if (!(await StatementProbe.unplanned(async () => await this.#copyRest(replacement)))) return false;
      //? Before the drop: a server that is restarted in the middle of it would come back to it again and again.
      await replacement.noteWhole(begun);
      if (!(await StatementProbe.unplanned(async () => await this.#readAhead(replacement)))) return false;
      return await this.#locks.schema(async () => {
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
      await this.#locks.release(REPLACE_LOCK_REF);
    }
  }

  async refused(error: unknown) {
    const why = error instanceof Error ? error.message : String(error);
    //? Only a lock or a disk changes by itself, and each try drops the whole index in place before that is taken back.
    if (!DatabaseUnavailableError.is(error) && ++this.#refusals >= MOST_REFUSALS)
      await this.#giveUp(`It could not be put in place (${why})`);
    else {
      this.#logger.warn(`The new search index is tried again: ${why}`);
      await this.giveRoomBack(error);
    }
  }

  /** Returns whether to put the new index in place now. Without the reading that only holds the server for longer. */
  async #readAhead(replacement: IndexReplacement) {
    const large = await replacement.oversize().catch(() => null);
    if (large) {
      this.#hash = null;
      const [size, most] = [large.size, large.most].map((bytes) => `${Math.ceil(bytes / 1024 ** 2)} MB`);
      this.#logger.info(
        `The new search index is whole. The one in place, "${large.table}", has about ${size}, and a server that answers takes away ${most} at most: the next start does that and frees the room. Until then searches go on with it and find every row`,
      );
      return false;
    }
    const isWanted = () => !this.#isClosed() && !!this.#hash;
    await replacement
      .readAhead(async (ms) => {
        await this.rest(ms);
        return isWanted() && (await this.#locks.renew(REPLACE_LOCK_REF));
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
        await this.rest(this.#pace.took(performance.now() - from, sizes.slice(at, next)));
        at = next;
        if (this.#isClosed() || !this.#hash || !(await this.#locks.renew(REPLACE_LOCK_REF))) return false;
      }
      after = rest.upTo;
    }
  }

  /** Takes the new index away where it leaves others too little to write: the one in place is whole all the while. */
  async giveRoomBack(error?: unknown) {
    const { replacement } = this.#engine;
    if (!this.#hash || !replacement) return false;
    const isShort = error ? SqliteFailure.isFull(error) : await replacement.isCramped();
    return isShort && (await this.#giveUp("The disk is nearly full"));
  }

  async #giveUp(why: string) {
    //? On a disk without a single page left this is refused as well: the step after the next failure comes back to it.
    const isGiven = await this.#locks
      .schema(async () => await this.#engine.replacement?.drop())
      .then(
        () => true,
        () => false,
      );
    if (!isGiven) return false;
    this.#hash = null;
    this.#logger.warn(
      `${why}, so the new search index is given up. Searches go on with the one in place; the next start looks again`,
    );
    return true;
  }

  async rest(ms: number) {
    await this.giveRoomBack();
    if (ms && !this.#isClosed() && !this.#owner.transactionKey?.()) await Promise.race([Bun.sleep(ms), this.#closed]);
  }
}
