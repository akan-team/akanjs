import { adapt } from "../adapt";
import { EndpointCacheKeys } from "../endpointCacheKeys";
import { CacheAdaptorRole, DatabaseAdaptorRole } from "./role.adaptor";

/** Drops an endpoint's `{ cache }` answers before their TTL, across instances: every entry, or the one for `args`. */
export class EndpointCacheControl extends adapt("endpointCacheControl", ({ plug }) => ({
  cache: plug(CacheAdaptorRole),
  database: plug(DatabaseAdaptorRole),
})) {
  /**
   * `args`: every declared argument in order, `null` for an omitted search one; not for slice lists. Answers `false` when
   * the cache failed. Inside a transaction it waits for the commit and answers `true`.
   */
  async invalidate(endpoint: string, args?: unknown[]): Promise<boolean> {
    let isDropped = true;
    //? Dropped sooner, a call that comes before the commit would store the old answer again.
    await this.database.afterCommit(async () => {
      isDropped = await this.#drop(endpoint, args);
    });
    return isDropped;
  }

  async #drop(endpoint: string, args?: unknown[]): Promise<boolean> {
    try {
      await EndpointCacheKeys.invalidate(this.cache, endpoint, args);
      return true;
    } catch (error) {
      this.logger.error(`Cache invalidation failed for ${endpoint}: ${String(error)}`);
      return false;
    }
  }
}
