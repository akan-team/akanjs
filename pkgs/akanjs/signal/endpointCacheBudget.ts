import { dayjs } from "akanjs/base";
import type { Logger } from "akanjs/common";
import type { CacheAdaptor } from "akanjs/service";

interface Held {
  window: number;
  /** Bytes this server may still store before it asks for more. */
  left: number;
  isFull: boolean;
}

interface Answer {
  endpoint: string;
  key: string;
  serialized: string;
  lifeMs: number;
}

/**
 * Bounds what the answers of one endpoint take in the cache, across every server that shares it: each answer, and all
 * those stored within one lifetime of them. An answer past either still goes to its caller, and is not stored.
 */
export class EndpointCacheBudget {
  //? Answers dropped by an invalidation stay until their TTL ends and count too, so a list refilled after every write to
  //? its model has to fit here many times over.
  static readonly defaultEndpointBytes = 1024 ** 3;
  static readonly defaultAnswerBytes = 16 * 1024 ** 2;
  static readonly #topic = "cacheBytes";
  static readonly #share = 1024 ** 2;
  static readonly #held = new Map<string, Held>();
  static readonly #largeSaid = new Set<string>();

  static get endpointBytes() {
    return EndpointCacheBudget.#bytesOf("AKAN_ENDPOINT_CACHE_MAX_BYTES", EndpointCacheBudget.defaultEndpointBytes);
  }

  static get answerBytes() {
    return EndpointCacheBudget.#bytesOf("AKAN_ENDPOINT_CACHE_MAX_ANSWER_BYTES", EndpointCacheBudget.defaultAnswerBytes);
  }

  static async admits(
    cache: Pick<CacheAdaptor, "incr">,
    { endpoint, key, serialized, lifeMs }: Answer,
    logger: Logger,
  ) {
    const bytes = Buffer.byteLength(key) + Buffer.byteLength(serialized);
    const { answerBytes, endpointBytes } = EndpointCacheBudget;
    if (bytes > answerBytes) {
      if (!EndpointCacheBudget.#largeSaid.has(endpoint))
        logger.warn(
          `An answer of "${endpoint}" takes ${bytes} bytes in the cache, more than the ${answerBytes} one may, so it is not stored. AKAN_ENDPOINT_CACHE_MAX_ANSWER_BYTES raises it.`,
        );
      EndpointCacheBudget.#largeSaid.add(endpoint);
      return false;
    }
    const window = Math.floor(Date.now() / lifeMs);
    const share = Math.min(EndpointCacheBudget.#share, Math.floor(endpointBytes / 8));
    const known = EndpointCacheBudget.#held.get(endpoint);
    //? The first share is not asked for, so an endpoint with little to store pays no round trip to be counted.
    const held = known?.window === window ? known : { window, left: share, isFull: false };
    EndpointCacheBudget.#held.set(endpoint, held);
    if (held.isFull) return false;
    if (held.left < bytes) {
      const asked = Math.max(bytes, share);
      const total = await cache.incr(EndpointCacheBudget.#topic, `${endpoint}:${window}`, asked, {
        expireAt: dayjs((window + 1) * lifeMs),
      });
      if (total > endpointBytes) {
        if (!held.isFull)
          logger.warn(
            `The answers of "${endpoint}" have taken ${endpointBytes} bytes in the cache, all one endpoint may within their lifetime, so none is stored until ${new Date((window + 1) * lifeMs).toISOString()}. A query whose arguments anybody can vary needs a rateLimit; AKAN_ENDPOINT_CACHE_MAX_BYTES raises the bound.`,
          );
        held.isFull = true;
        return false;
      }
      held.left += asked;
    }
    held.left -= bytes;
    return true;
  }

  static reset() {
    EndpointCacheBudget.#held.clear();
    EndpointCacheBudget.#largeSaid.clear();
  }

  static #bytesOf(name: string, fallback: number) {
    const bytes = Number(process.env[name]);
    return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : fallback;
  }
}
