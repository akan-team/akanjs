import { AkanError } from "akanjs/base";
import {
  type Adaptor,
  type CacheAdaptor,
  CacheAdaptorRole,
  type DatabaseAdaptor,
  DatabaseAdaptorRole,
  DatabaseUnavailableError,
  EndpointCacheKeys,
} from "akanjs/service";
import dayjs from "dayjs";
import { AnswerShape } from "./answerShape";
import { EndpointCacheBudget } from "./endpointCacheBudget";
import type { EndpointInfo } from "./endpointInfo";
import type { SignalContext } from "./signalContext";
import { TaggedJson } from "./TaggedJson";
import { traceCache } from "./trace";

interface EndpointFlight {
  startedAt: number;
  run: Promise<EndpointOutcome>;
}
interface EndpointOutcome {
  serialized: string | undefined;
  result: unknown;
}

const inflight = new Map<string, EndpointFlight>();
const FLIGHT_CAP_MS = 60_000;

// Not a middleware: it runs after the guards (which a lib's account middleware feeds), so a hit reaches only an
// admitted caller, inside the `timeout` deadline. The entry is shared, hence no internal arguments.
export class EndpointCache {
  static #refused = new Set<string>();
  static readonly #away = new Set<string>();

  static declares(endpointInfo: EndpointInfo): boolean {
    const ttl = endpointInfo.signalOption.cache;
    return !!ttl && Number.isFinite(ttl) && ttl > 0;
  }

  static async through(context: SignalContext, run: () => Promise<unknown>) {
    const ttl = context.endpointInfo.signalOption.cache;
    if (!ttl || !EndpointCache.declares(context.endpointInfo)) return await run();
    if (!EndpointCache.#cacheable(context) || EndpointCache.#isInTransaction(context)) return await run();
    const cache = context.getAdaptor(CacheAdaptorRole) as unknown as CacheAdaptor;
    const callKey = await EndpointCache.#key(context, cache);
    if (callKey === undefined) return await run();
    const { key, answer } = await EndpointCache.#read(context, cache, callKey);
    if (answer !== undefined) {
      traceCache(true);
      return answer;
    }
    traceCache(false);
    const joined = inflight.get(key);
    const outcome =
      joined && EndpointCache.#joinable(context, joined)
        ? await joined.run
        : await EndpointCache.#lead(context, cache, key, ttl, run);
    return EndpointCache.#own(context, outcome);
  }
  //? A call made in this process may read what a transaction has not stored yet, and may never store.
  static #isInTransaction(context: SignalContext) {
    try {
      const database: Adaptor & Pick<DatabaseAdaptor, "transactionKey"> = context.getAdaptor(DatabaseAdaptorRole);
      return !!database.transactionKey?.();
    } catch (error) {
      return AkanError.is(error, "transactionUndone") || DatabaseUnavailableError.is(error);
    }
  }
  //? A run the Timeout middleware abandoned never settles, so one older than the deadline is no longer joined.
  static #joinable(context: SignalContext, flight: EndpointFlight) {
    return performance.now() - flight.startedAt <= (context.endpointInfo.signalOption.timeout || FLIGHT_CAP_MS);
  }
  static #lead(context: SignalContext, cache: CacheAdaptor, key: string, ttl: number, run: () => Promise<unknown>) {
    const flight = { startedAt: performance.now() } as EndpointFlight;
    flight.run = (async () => {
      const result = await run();
      const serialized = EndpointCache.#serialize(context, result);
      if (serialized !== undefined && inflight.get(key) === flight)
        await EndpointCache.#write(context, cache, key, serialized, ttl);
      return { serialized, result };
    })().finally(() => {
      if (inflight.get(key) === flight) inflight.delete(key);
    });
    inflight.set(key, flight);
    return flight.run;
  }
  // Each caller parses its own copy, as a hit does: a middleware or resolveField that edits it reaches no other caller.
  static #own(context: SignalContext, { serialized, result }: EndpointOutcome) {
    if (serialized === undefined) return result;
    try {
      const { returnRef, arrDepth } = context.endpointInfo.returns;
      return TaggedJson.parse(serialized, { ref: returnRef, arrDepth });
    } catch (error) {
      context.adaptor.logger.warn(`Cache read failed for ${context.key}: ${String(error)}`);
      return result;
    }
  }
  static #cacheable(context: SignalContext) {
    if (context.endpointInfo.type === "query" && context.endpointInfo.internalArgs.length === 0) return true;
    if (EndpointCache.#refused.has(context.key)) return false;
    EndpointCache.#refused.add(context.key);
    const reason =
      context.endpointInfo.type === "query"
        ? "it takes an internal argument, so its answer is the caller's and not a shared one"
        : `a ${context.endpointInfo.type} is never cached`;
    context.adaptor.logger.warn(`"${context.key}" declares \`cache\` and cannot take one: ${reason}.`);
    return false;
  }
  // A cache backend that is down must not take the endpoint down with it: the call runs uncached instead.
  static async #key(context: SignalContext, cache: CacheAdaptor) {
    try {
      const key = await EndpointCacheKeys.entryKey(cache, context.key, context.args);
      EndpointCache.#away.delete(context.key);
      return key;
    } catch (error) {
      EndpointCache.#failed(context, "read", error);
      return undefined;
    }
  }
  //? A cache that is away fails every call the same way, so an endpoint says it once until the cache answers again.
  static #failed(context: SignalContext, what: "read" | "write", error: unknown) {
    if (DatabaseUnavailableError.is(error)) {
      if (EndpointCache.#away.has(context.key)) return;
      EndpointCache.#away.add(context.key);
    }
    context.adaptor.logger.warn(`Cache ${what} failed for ${context.key}: ${String(error)}`);
  }
  static async #read(context: SignalContext, cache: CacheAdaptor, callKey: string) {
    let key = callKey;
    try {
      const entry = await EndpointCacheKeys.read(cache, callKey);
      key = entry.key;
      if (entry.stored == null) return { key };
      const { returns } = context.endpointInfo;
      const answer = AnswerShape.open(entry.stored, returns);
      if (answer !== null)
        return { key, answer: TaggedJson.parse(answer, { ref: returns.returnRef, arrDepth: returns.arrDepth }) };
      //? Only while it is still that answer: an invalidation since then left a mark in its place, which has to stay.
      await cache.releaseLease(EndpointCacheKeys.topic, key, entry.stored);
      return { key };
    } catch (error) {
      EndpointCache.#failed(context, "read", error);
      await cache.delete(EndpointCacheKeys.topic, key).catch(() => undefined);
      return { key };
    }
  }
  static #serialize(context: SignalContext, result: unknown) {
    try {
      // `undefined` has no JSON spelling, and an entry holding the string "undefined" would parse back as garbage.
      return TaggedJson.stringify(result);
    } catch (error) {
      context.adaptor.logger.warn(`Cache write failed for ${context.key}: ${String(error)}`);
      return undefined;
    }
  }
  static async #write(context: SignalContext, cache: CacheAdaptor, key: string, answerText: string, ttl: number) {
    try {
      const serialized = AnswerShape.seal(answerText, context.endpointInfo.returns);
      // Capped at the generation's life: an entry outliving its token is stored but no read can reach it.
      const lifeMs = Math.min(ttl, EndpointCacheKeys.generationTtlMs);
      const answer = { endpoint: context.key, key, serialized, lifeMs };
      if (!(await EndpointCacheBudget.admits(cache, answer, context.adaptor.logger))) return;
      await cache.setIfAbsent(EndpointCacheKeys.topic, key, serialized, {
        expireAt: dayjs().add(lifeMs, "millisecond"),
      });
    } catch (error) {
      EndpointCache.#failed(context, "write", error);
    }
  }
}
