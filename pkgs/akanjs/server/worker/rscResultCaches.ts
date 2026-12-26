import type { Logger } from "akanjs/common";
import { untrackedCookies } from "akanjs/fetch";
import { isDevBuild } from "../routing/devBuild";
import {
  LruTtlCache,
  type LruTtlCacheOptions,
  parsePositiveInt,
  resolvePublicRouteCacheEntryDecision,
  type RouteCacheEntry,
  type RouteCacheInvalidation,
} from "../shared/cachePolicy";
import { RouteCacheDrops, type RouteCacheSite } from "../shared/routeCacheDrops";
import { type RouteCacheLookupReason, RouteCacheTally } from "../shared/routeCacheTally";
import type { CachedRscResult } from "./rscWorkerCache";

/** Well above any sensible TTL: this reclaims a cache nobody is reading, not tracks expiry closely. */
const RESULT_CACHE_SWEEP_INTERVAL_MS = 60_000;
const DEFAULT_RSC_RESULT_CACHE_MAX_ENTRIES = 1000;
const DEFAULT_RSC_RESULT_CACHE_MAX_BYTES = 32 * 1024 * 1024;

export class RscResultCaches {
  readonly #logger: Logger;
  // Flight payloads have no natural size cap; without byte ceilings a few heavy routes fill every entry with MBs.
  readonly resultCache = new LruTtlCache<CachedRscResult>(
    parsePositiveInt(process.env.AKAN_RSC_RESULT_CACHE_MAX_ENTRIES) ?? DEFAULT_RSC_RESULT_CACHE_MAX_ENTRIES,
    RscResultCaches.#resultCacheOptions(),
  );
  readonly patchResultCache = new LruTtlCache<CachedRscResult>(
    parsePositiveInt(process.env.AKAN_RSC_RESULT_CACHE_MAX_ENTRIES) ?? DEFAULT_RSC_RESULT_CACHE_MAX_ENTRIES,
    RscResultCaches.#resultCacheOptions(),
  );
  readonly drops: RouteCacheDrops;
  resultCacheHits = 0;
  resultCacheMisses = 0;
  resultCacheBypass = 0;

  constructor(logger: Logger, siteOf?: () => RouteCacheSite) {
    this.#logger = logger;
    this.drops = new RouteCacheDrops(siteOf);
  }

  invalidate(invalidation: RouteCacheInvalidation) {
    this.drops.drop(invalidation, this.resultCache, this.patchResultCache);
  }

  getResultCacheEntry(request: Request, url: URL): { entry: RouteCacheEntry | null; reason?: string } {
    const decision = resolvePublicRouteCacheEntryDecision({
      request,
      url,
      theme: untrackedCookies().get("theme")?.value,
      defaultEnabled: !isDevBuild(),
      defaultAllow: !isDevBuild(),
      env: {
        enabled: process.env.AKAN_RSC_RESULT_CACHE,
        ttl: process.env.AKAN_RSC_RESULT_CACHE_TTL,
        allow: process.env.AKAN_RSC_RESULT_CACHE_PATHS,
        deny: process.env.AKAN_RSC_RESULT_CACHE_EXCLUDE_PATHS,
      },
    });
    if (!decision.entry) {
      this.resultCacheBypass += 1;
      RouteCacheTally.bypass("rsc", decision.reason);
    }
    return decision;
  }

  unmatchedEntry(): { entry: null; reason?: string } {
    RouteCacheTally.bypass("rsc", "no-route");
    return { entry: null };
  }

  static #resultCacheOptions(): LruTtlCacheOptions<CachedRscResult> {
    return {
      sizeOf: (result) => result.body.byteLength,
      maxBytes: LruTtlCache.parseByteCeiling(
        process.env.AKAN_RSC_RESULT_CACHE_MAX_BYTES,
        DEFAULT_RSC_RESULT_CACHE_MAX_BYTES,
      ),
      maxEntryBytes: LruTtlCache.parseByteCeiling(process.env.AKAN_RSC_RESULT_CACHE_MAX_BODY_BYTES),
      sweepIntervalMs: RESULT_CACHE_SWEEP_INTERVAL_MS,
    };
  }

  getCached(
    cache: LruTtlCache<CachedRscResult>,
    cacheKey: string,
    reason: RouteCacheLookupReason,
  ): CachedRscResult | null {
    const cached = cache.get(cacheKey);
    if (cached) this.resultCacheHits += 1;
    else this.resultCacheMisses += 1;
    //? A patch entry found can still be refused for the target's router state, so only full lookups are an outcome.
    if (cache === this.resultCache) RouteCacheTally.lookup("rsc", cached !== null, reason);
    return cached;
  }

  store(kind: string, cache: LruTtlCache<CachedRscResult>, cacheKey: string, result: CachedRscResult, ttl: number) {
    if (cache.set(cacheKey, result, ttl)) return;
    this.#logger.verbose(
      `${kind} result cache store skipped pathname=${result.pathname} bytes=${result.body.byteLength} reason=body-too-large`,
    );
  }
}
