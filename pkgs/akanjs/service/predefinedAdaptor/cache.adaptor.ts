import { AkanError, type BaseEnv, type Dayjs, getEnv } from "akanjs/base";
import type { Redis, RedisOptions } from "ioredis";
import { adapt } from "../adapt";
import { DatabaseAddress } from "./databaseAddress";
import { RedisLink } from "./redisLink";
import { RedisPulse } from "./redisPulse";

export interface CacheSetOptions {
  expireAt?: Dayjs;
}

/** An object, an array or a boolean is stored as JSON and read back parsed, so a class instance returns as its JSON. */
export type CacheValue = string | number | boolean | Uint8Array | object;

export interface CacheAdaptor {
  set(topic: string, key: string, value: CacheValue, option?: CacheSetOptions): Promise<void>;
  get<T extends CacheValue = CacheValue>(topic: string, key: string): Promise<T | undefined>;
  delete(topic: string, key: string): Promise<void>;
  /** Reads and removes in one step: of two callers racing for a one-time value, one gets it and the other nothing. */
  getDel<T extends CacheValue = CacheValue>(topic: string, key: string): Promise<T | undefined>;
  /** Writes only where nothing live is stored, and answers whether this call wrote. */
  setIfAbsent(topic: string, key: string, value: CacheValue, option?: CacheSetOptions): Promise<boolean>;
  /**
   * Adds `by` and answers the sum. A counter this call creates takes `expireAt`; a live one keeps its own. A live value
   * that is not a number is left as it is, and the call throws.
   */
  incr(topic: string, key: string, by?: number, option?: CacheSetOptions): Promise<number>;
  /** Takes the lease for `owner` when nobody else holds a live one; the holder calling again renews it. */
  acquireLease(topic: string, key: string, owner: string, ttlMs: number): Promise<boolean>;
  /** Extends a lease `owner` still holds, and answers false once it lapsed or passed to someone else. */
  renewLease(topic: string, key: string, owner: string, ttlMs: number): Promise<boolean>;
  releaseLease(topic: string, key: string, owner: string): Promise<void>;
  getClient?(): Redis;
  hset(topic: string, key: string, subKey: string, value: CacheValue, option?: CacheSetOptions): Promise<void>;
  hget<T extends CacheValue = CacheValue>(topic: string, key: string, subKey: string): Promise<T | undefined>;
  hdelete(topic: string, key: string, subKey: string): Promise<void>;
  hkeys(topic: string, key: string): Promise<string[]>;
  hentries<T extends CacheValue = CacheValue>(topic: string, key: string): Promise<[string, T][]>;
  hclear(topic: string, key: string): Promise<void>;
  hgetDel<T extends CacheValue = CacheValue>(topic: string, key: string, subKey: string): Promise<T | undefined>;
  hsetIfAbsent(
    topic: string,
    key: string,
    subKey: string,
    value: CacheValue,
    option?: CacheSetOptions,
  ): Promise<boolean>;
  hincr(topic: string, key: string, subKey: string, by?: number, option?: CacheSetOptions): Promise<number>;
}

interface RedisEnv extends BaseEnv {
  redis?: { username?: string; password?: string };
}

export class RedisCache
  extends adapt("redisCache", ({ env }) => ({
    redis: env(async ({ redis = {} }: RedisEnv): Promise<Redis> => {
      const { Redis } = await import("ioredis");
      // `option.ts` credentials win over the URL's; none named is an unauthenticated (local, in-cluster) Redis.
      const options: RedisOptions = {
        lazyConnect: true,
        //? A managed failover may leave this connection on the old primary, which refuses writes from then on.
        reconnectOnError: (error) => (error.message.startsWith("READONLY") ? 2 : false),
        ...(redis.username ? { username: redis.username } : {}),
        ...(redis.password ? { password: redis.password } : {}),
      };
      const url = RedisCache.resolveUrl();
      const address = new DatabaseAddress("REDIS_URI", url);
      const client = address.read(() => new Redis(url, options));
      RedisPulse.keep(client);
      await address.reach(async () => await RedisLink.open(client));
      return client;
    }),
    // Keys and channels sit under app and environment, or two apps sharing a Redis would swap sessions and events.
    keyPrefix: env(() => {
      const { repoName, appName, environment } = getEnv();
      return `${repoName}:${appName}:${environment}:`;
    }),
  }))
  implements CacheAdaptor
{
  /** `REDIS_URI` (`rediss://` for TLS) is required outside local: a guessed host is a split brain that boots. */
  static resolveUrl() {
    if (process.env.REDIS_URI) return process.env.REDIS_URI;
    const { environment, operationMode, databaseMode } = getEnv();
    if (environment === "local") return "redis://localhost:6379";
    // `akan start` against a remote environment tunnels its Redis and names the local end here.
    if (operationMode === "local") return `redis://${process.env.REDIS_HOST ?? "localhost"}`;
    throw new AkanError(
      "redisUriMissing",
      `REDIS_URI is not set. The ${databaseMode ?? "multiple"} database mode keeps its cache, queue and pubsub in Redis, and every instance has to reach the same one.`,
    );
  }

  //* A value's type rides in front as `\0` plus a type letter; a string not starting with `\0` is stored as itself.
  static #encode(value: CacheValue): string | Buffer {
    if (typeof value === "string") return value.startsWith("\0") ? `\0s${value}` : value;
    if (typeof value === "number") return `\0n${value}`;
    if (value instanceof Uint8Array)
      return Buffer.concat([RedisCache.#bufferTag, Buffer.from(value.buffer, value.byteOffset, value.byteLength)]);
    return `\0j${JSON.stringify(value ?? null)}`;
  }
  static readonly #bufferTag = Buffer.from([0, 0x62]);
  static #decode<T>(raw: Buffer | null | undefined): T | undefined {
    if (raw === null || raw === undefined) return undefined;
    if (raw[0] !== 0 || raw.length < 2) return raw.toString() as T;
    const body = raw.subarray(2);
    switch (raw[1]) {
      case 0x6e:
        return Number(body.toString()) as T;
      case 0x62:
        return Buffer.from(body) as T;
      case 0x6a:
        return JSON.parse(body.toString()) as T;
      default:
        return body.toString() as T;
    }
  }

  // `%.17g` spells every integer a double holds exactly without an exponent; Lua's own `tostring` rounds to 14 digits.
  static readonly #incrScript = `
local raw = redis.call("GET", KEYS[1])
local current = 0
if raw then
  if string.byte(raw, 1) == 0 then
    if string.sub(raw, 2, 2) ~= "n" then return redis.error_reply("ERR cached value is not a number") end
    current = tonumber(string.sub(raw, 3))
  else
    current = tonumber(raw)
  end
  if not current then return redis.error_reply("ERR cached value is not a number") end
end
local sum = string.format("%.17g", current + tonumber(ARGV[1]))
if raw then
  redis.call("SET", KEYS[1], "\\0n" .. sum, "KEEPTTL")
elseif ARGV[2] ~= "" then
  redis.call("SET", KEYS[1], "\\0n" .. sum, "PXAT", ARGV[2])
else
  redis.call("SET", KEYS[1], "\\0n" .. sum)
end
return sum`;
  static readonly #acquireScript = `
local holder = redis.call("GET", KEYS[1])
if holder and holder ~= ARGV[1] then return 0 end
redis.call("SET", KEYS[1], ARGV[1], "PX", ARGV[2])
return 1`;
  static readonly #renewScript = `
if redis.call("GET", KEYS[1]) ~= ARGV[1] then return 0 end
redis.call("PEXPIRE", KEYS[1], ARGV[2])
return 1`;
  static readonly #releaseScript = `
if redis.call("GET", KEYS[1]) == ARGV[1] then redis.call("DEL", KEYS[1]) end
return 0`;

  #link: RedisLink | null = null;
  /** What bounds a call's wait for Redis, for whoever else sends commands on this connection. */
  get link(): RedisLink {
    this.#link ??= new RedisLink(this.redis, this.logger);
    return this.#link;
  }
  #key(topic: string, key: string) {
    return `${this.keyPrefix}${topic}:${key}`;
  }
  async set(topic: string, key: string, value: CacheValue, option: CacheSetOptions = {}): Promise<void> {
    const expireTime = option.expireAt?.toDate().getTime();
    const args = [this.#key(topic, key), RedisCache.#encode(value)] as const;
    await this.link.write(() => (expireTime ? this.redis.set(...args, "PXAT", expireTime) : this.redis.set(...args)));
  }
  async get<T extends CacheValue = CacheValue>(topic: string, key: string): Promise<T | undefined> {
    return RedisCache.#decode<T>(await this.link.read(() => this.redis.getBuffer(this.#key(topic, key))));
  }
  async delete(topic: string, key: string) {
    await this.link.write(() => this.redis.del(this.#key(topic, key)));
  }
  async getDel<T extends CacheValue = CacheValue>(topic: string, key: string): Promise<T | undefined> {
    return RedisCache.#decode<T>(await this.link.write(() => this.redis.getdelBuffer(this.#key(topic, key))));
  }
  async setIfAbsent(topic: string, key: string, value: CacheValue, option: CacheSetOptions = {}): Promise<boolean> {
    const expireTime = option.expireAt?.toDate().getTime();
    const args = [this.#key(topic, key), RedisCache.#encode(value)] as const;
    const written = await this.link.write(() =>
      expireTime ? this.redis.set(...args, "PXAT", expireTime, "NX") : this.redis.set(...args, "NX"),
    );
    return written === "OK";
  }
  async incr(topic: string, key: string, by = 1, option: CacheSetOptions = {}): Promise<number> {
    const expireTime = option.expireAt?.toDate().getTime();
    return Number(await this.#eval(RedisCache.#incrScript, [this.#key(topic, key)], by, expireTime ?? ""));
  }
  //? Redis refuses an expiry that is no whole number.
  async acquireLease(topic: string, key: string, owner: string, ttlMs: number): Promise<boolean> {
    return Number(await this.#eval(RedisCache.#acquireScript, [this.#key(topic, key)], owner, Math.ceil(ttlMs))) === 1;
  }
  async renewLease(topic: string, key: string, owner: string, ttlMs: number): Promise<boolean> {
    return Number(await this.#eval(RedisCache.#renewScript, [this.#key(topic, key)], owner, Math.ceil(ttlMs))) === 1;
  }
  async releaseLease(topic: string, key: string, owner: string): Promise<void> {
    await this.#eval(RedisCache.#releaseScript, [this.#key(topic, key)], owner);
  }
  async #eval(script: string, keys: string[], ...args: (string | number | Buffer)[]) {
    return await this.link.write(() => this.redis.eval(script, keys.length, ...keys, ...args));
  }

  //* A field's expiry is a sorted-set score: `PEXPIREAT` would expire the whole hash and `HPEXPIREAT` needs Redis 7.4.
  //* Expired fields are purged on every write and listing, and read as missing until then.
  //? A hash nobody touches again would stay for good, so the keys themselves end with their last field.
  static readonly #settleScript = `
if redis.call("HLEN", KEYS[1]) == redis.call("ZCARD", KEYS[2]) then
  local last = redis.call("ZREVRANGE", KEYS[2], 0, 0, "WITHSCORES")[2]
  if last then for _, key in ipairs(KEYS) do redis.call("PEXPIREAT", key, string.format("%.0f", tonumber(last))) end end
else for _, key in ipairs(KEYS) do redis.call("PERSIST", key) end end`;
  static readonly #purgeScript = `
local expired = redis.call("ZRANGEBYSCORE", KEYS[2], "-inf", ARGV[1], "LIMIT", 0, 500)
if #expired > 0 then
  redis.call("HDEL", KEYS[1], unpack(expired))
  redis.call("ZREM", KEYS[2], unpack(expired))
end${RedisCache.#settleScript}
return #expired`;
  static readonly #hgetDelScript = `
local value = redis.call("HGET", KEYS[1], ARGV[1])
if not value then return false end
local expireAt = redis.call("ZSCORE", KEYS[2], ARGV[1])
redis.call("HDEL", KEYS[1], ARGV[1])
redis.call("ZREM", KEYS[2], ARGV[1])
if expireAt and tonumber(expireAt) <= tonumber(ARGV[2]) then return false end
return value`;
  static readonly #hsetIfAbsentScript = `
if redis.call("HEXISTS", KEYS[1], ARGV[1]) == 1 then
  local expireAt = redis.call("ZSCORE", KEYS[2], ARGV[1])
  if not expireAt or tonumber(expireAt) > tonumber(ARGV[3]) then return 0 end
end
redis.call("HSET", KEYS[1], ARGV[1], ARGV[2])
if ARGV[4] ~= "" then redis.call("ZADD", KEYS[2], ARGV[4], ARGV[1]) else redis.call("ZREM", KEYS[2], ARGV[1]) end${RedisCache.#settleScript}
return 1`;
  static readonly #hincrScript = `
local raw = redis.call("HGET", KEYS[1], ARGV[1])
local expireAt = redis.call("ZSCORE", KEYS[2], ARGV[1])
local live = raw and (not expireAt or tonumber(expireAt) > tonumber(ARGV[3]))
local current = 0
if live then
  if string.byte(raw, 1) == 0 then
    if string.sub(raw, 2, 2) ~= "n" then return redis.error_reply("ERR cached value is not a number") end
    current = tonumber(string.sub(raw, 3))
  else
    current = tonumber(raw)
  end
  if not current then return redis.error_reply("ERR cached value is not a number") end
end
local sum = string.format("%.17g", current + tonumber(ARGV[2]))
redis.call("HSET", KEYS[1], ARGV[1], "\\0n" .. sum)
if not live then
  if ARGV[4] ~= "" then redis.call("ZADD", KEYS[2], ARGV[4], ARGV[1]) else redis.call("ZREM", KEYS[2], ARGV[1]) end${RedisCache.#settleScript}
end
return sum`;
  // One hash tag keeps a hash and its expiry set on one Redis Cluster slot, as the scripts touch both.
  #hashKeys(topic: string, key: string) {
    const hashKey = `${this.keyPrefix}{${topic}:${key}}`;
    return { hashKey, ttlKey: `${hashKey}:__ttl` };
  }
  async #purgeExpired(topic: string, key: string) {
    const { hashKey, ttlKey } = this.#hashKeys(topic, key);
    while (Number(await this.#eval(RedisCache.#purgeScript, [hashKey, ttlKey], Date.now())) >= 500);
  }
  async hset(topic: string, key: string, subKey: string, value: CacheValue, option?: CacheSetOptions): Promise<void> {
    const expireTime = option?.expireAt?.toDate().getTime();
    const { hashKey, ttlKey } = this.#hashKeys(topic, key);
    const encoded = RedisCache.#encode(value);
    await this.link.write(() => {
      const write = this.redis.multi().hset(hashKey, subKey, encoded);
      return (expireTime ? write.zadd(ttlKey, expireTime, subKey) : write.zrem(ttlKey, subKey)).exec();
    });
    await this.#purgeExpired(topic, key);
  }
  async hget<T extends CacheValue = CacheValue>(topic: string, key: string, subKey: string): Promise<T | undefined> {
    const { hashKey, ttlKey } = this.#hashKeys(topic, key);
    const replies = await this.link.read(() =>
      this.redis.multi().hgetBuffer(hashKey, subKey).zscore(ttlKey, subKey).exec(),
    );
    const value = replies?.[0]?.[1] as Buffer | null | undefined;
    const expireAt = replies?.[1]?.[1] as string | null | undefined;
    if (expireAt !== null && expireAt !== undefined && Number(expireAt) <= Date.now()) return undefined;
    return RedisCache.#decode<T>(value);
  }
  async hdelete(topic: string, key: string, subKey: string): Promise<void> {
    const { hashKey, ttlKey } = this.#hashKeys(topic, key);
    await this.link.write(() => this.redis.multi().hdel(hashKey, subKey).zrem(ttlKey, subKey).exec());
  }
  async hkeys(topic: string, key: string): Promise<string[]> {
    await this.#purgeExpired(topic, key);
    return await this.link.read(() => this.redis.hkeys(this.#hashKeys(topic, key).hashKey));
  }
  async hentries<T extends CacheValue = CacheValue>(topic: string, key: string): Promise<[string, T][]> {
    await this.#purgeExpired(topic, key);
    const values = await this.link.read(() => this.redis.hgetallBuffer(this.#hashKeys(topic, key).hashKey));
    return Object.entries(values).map(([subKey, value]) => [subKey, RedisCache.#decode<T>(value) as T]);
  }
  async hclear(topic: string, key: string): Promise<void> {
    const { hashKey, ttlKey } = this.#hashKeys(topic, key);
    await this.link.write(() => this.redis.del(hashKey, ttlKey));
  }
  async hgetDel<T extends CacheValue = CacheValue>(topic: string, key: string, subKey: string): Promise<T | undefined> {
    const { hashKey, ttlKey } = this.#hashKeys(topic, key);
    const args = [RedisCache.#hgetDelScript, 2, hashKey, ttlKey, subKey, Date.now()];
    const value = await this.link.write(() => this.redis.callBuffer("EVAL", ...args));
    return RedisCache.#decode<T>(value as Buffer | null);
  }
  async hsetIfAbsent(
    topic: string,
    key: string,
    subKey: string,
    value: CacheValue,
    option: CacheSetOptions = {},
  ): Promise<boolean> {
    const { hashKey, ttlKey } = this.#hashKeys(topic, key);
    const expireTime = option.expireAt?.toDate().getTime() ?? "";
    const args = [subKey, RedisCache.#encode(value), Date.now(), expireTime];
    return Number(await this.#eval(RedisCache.#hsetIfAbsentScript, [hashKey, ttlKey], ...args)) === 1;
  }
  async hincr(topic: string, key: string, subKey: string, by = 1, option: CacheSetOptions = {}): Promise<number> {
    const { hashKey, ttlKey } = this.#hashKeys(topic, key);
    const expireTime = option.expireAt?.toDate().getTime() ?? "";
    const args = [subKey, by, Date.now(), expireTime];
    return Number(await this.#eval(RedisCache.#hincrScript, [hashKey, ttlKey], ...args));
  }
  getClient(): Redis {
    return this.redis;
  }
  override async onDestroy() {
    this.redis.disconnect();
  }
}
