import { Binary, dayjs, FIELD_META } from "akanjs/base";
import { plainFieldsOf } from "akanjs/common";
import type { CacheAdaptor } from "./predefinedAdaptor/cache.adaptor";

// A random per-endpoint token, replaced on invalidation and never reused, so a lost generation revives no entries.
/** @internal */
export class EndpointCacheKeys {
  static readonly topic = "cache";
  static readonly generationTtlMs = 86_400_000;
  static readonly #generationTopic = "cacheGeneration";
  //? Left where a dropped answer was, and longer than a query runs: one that began before the drop finds its place taken.
  static readonly #droppedTtlMs = 600_000;
  //? Not JSON, so an instance of an earlier release cannot take it for an answer.
  static readonly #dropped = "dropped:";
  static readonly #tag = "\u0000akan";

  static async entryKey(cache: Pick<CacheAdaptor, "get" | "setIfAbsent">, endpoint: string, args: unknown[]) {
    return `${endpoint}:${await EndpointCacheKeys.#generation(cache, endpoint)}:${EndpointCacheKeys.textOf(args)}`;
  }

  /** A call's arguments as JSON text, the same for two calls only when their arguments are. */
  static textOf(args: unknown[]) {
    return JSON.stringify(EndpointCacheKeys.#tagged(args));
  }

  //? JSON spells a Map `{}` and bytes an index map, so two calls that differ only there would share one text.
  static #tagged(value: unknown): unknown {
    const tag = EndpointCacheKeys.#tag;
    if (value instanceof Map)
      return { [tag]: "map", entries: [...value].map(([key, item]) => [key, EndpointCacheKeys.#tagged(item)]) };
    if (ArrayBuffer.isView(value))
      return {
        [tag]: "bytes",
        base64: Binary.serializeValue(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)),
      };
    if (Array.isArray(value)) return value.map((item) => EndpointCacheKeys.#tagged(item));
    if (!EndpointCacheKeys.#isRecord(value)) return value;
    return Object.fromEntries(
      Object.entries(plainFieldsOf(value)).map(([key, item]) => [key, EndpointCacheKeys.#tagged(item)]),
    );
  }

  static #isRecord(value: unknown): value is object {
    if (!value || typeof value !== "object") return false;
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype === null || prototype === Object.prototype) return true;
    const modelCls: unknown = (value as { constructor?: unknown }).constructor;
    return typeof modelCls === "function" && FIELD_META in modelCls;
  }

  /** What is stored for `key`, and the key its answer lives under since the last time it was dropped. */
  static async read(cache: Pick<CacheAdaptor, "get">, key: string): Promise<{ key: string; stored?: string }> {
    const stored = await cache.get<string>(EndpointCacheKeys.topic, key);
    if (!stored?.startsWith(EndpointCacheKeys.#dropped)) return { key, stored };
    const next = `${key}:${stored}`;
    return { key: next, stored: await cache.get<string>(EndpointCacheKeys.topic, next) };
  }

  static async invalidate(
    cache: Pick<CacheAdaptor, "get" | "set" | "setIfAbsent">,
    endpoint: string,
    args?: unknown[],
  ) {
    if (args) {
      const key = await EndpointCacheKeys.entryKey(cache, endpoint, args);
      await cache.set(EndpointCacheKeys.topic, key, `${EndpointCacheKeys.#dropped}${crypto.randomUUID()}`, {
        expireAt: dayjs().add(EndpointCacheKeys.#droppedTtlMs, "millisecond"),
      });
    } else
      await cache.set(EndpointCacheKeys.#generationTopic, endpoint, crypto.randomUUID(), EndpointCacheKeys.#expiry());
  }

  static async #generation(cache: Pick<CacheAdaptor, "get" | "setIfAbsent">, endpoint: string) {
    const current = await cache.get<string>(EndpointCacheKeys.#generationTopic, endpoint);
    if (current !== undefined) return current;
    const fresh = crypto.randomUUID();
    if (await cache.setIfAbsent(EndpointCacheKeys.#generationTopic, endpoint, fresh, EndpointCacheKeys.#expiry()))
      return fresh;
    return (await cache.get<string>(EndpointCacheKeys.#generationTopic, endpoint)) ?? fresh;
  }

  static #expiry() {
    return { expireAt: dayjs().add(EndpointCacheKeys.generationTtlMs, "millisecond") };
  }
}
