import type { SearchIndexOwner } from "./types";

const LOCK_META_PREFIX = "search:lock:";
// The claim of a process that died counts for this long; a live backfill renews its own after every step.
const CLAIM_TTL_MS = 30_000;
export const OPTIMIZE_LOCK_REF = "__optimize";
export const REPLACE_LOCK_REF = "__replace";

/** Which of the processes on one database writes a ref, merges the index or changes the schema. */
export class SearchLocks {
  readonly #owner: SearchIndexOwner;
  readonly #isClosed: () => boolean;
  readonly #claims = new Map<string, string>();

  constructor(owner: SearchIndexOwner, isClosed: () => boolean) {
    this.#owner = owner;
    this.#isClosed = isClosed;
  }

  async schema<T>(run: () => Promise<T>) {
    const owner = this.#owner;
    if (owner.lockSchema) return await owner.lockSchema(run);
    return await (owner.transaction ? owner.transaction(run) : run());
  }

  /**
   * One conditional upsert, not read-then-write in `transaction()`: its AsyncLocalStorage nesting check would open a
   * second `BEGIN IMMEDIATE` from an unrelated context. The token is epoch ms, past a 32-bit integer.
   */
  async claim(ref: string, ttlMs = CLAIM_TTL_MS) {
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

  async isAnyClaimed() {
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

  async isClaimedElsewhere(ref: string) {
    const token = await this.#owner.getMeta(`${LOCK_META_PREFIX}${ref}`);
    return !!token && token !== this.#claims.get(ref) && Number(token) >= Date.now() - CLAIM_TTL_MS;
  }

  /** Renew and release match the stored token, or a process stalled past the TTL would steal back a replaced claim. */
  async renew(ref: string) {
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

  async release(ref: string) {
    const held = this.#claims.get(ref);
    if (!held) return;
    try {
      await this.#owner
        .getConnection()
        .execute(`DELETE FROM "_akan_meta" WHERE "key" = ? AND "value" = ?`, [`${LOCK_META_PREFIX}${ref}`, held]);
      this.#claims.delete(ref);
    } catch (error) {
      //? A stop does not wait for another process's lock: a claim that is not renewed ends by itself.
      if (!this.#isClosed()) throw error;
    }
  }
}
