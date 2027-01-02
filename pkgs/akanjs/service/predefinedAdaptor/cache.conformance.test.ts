import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { Any, dayjs, enumOf, Float, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { ConformanceEnv } from "../../test/conformance";
import { adapt } from "../adapt";
import { getDefaultInjectRegistry, InjectInfo } from "../injectInfo";
import type { CacheAdaptor, RedisCache } from "./cache.adaptor";
import { CacheAdaptorRole } from "./role.adaptor";

// Solid's answers are the contract; a Redis divergence is `test.failingIf(onRedis)` with its id from
// `local/database-modes/01-multiple-redis.md`, and turns red once fixed. An id on a plain `test` is a fixed defect.

class MemoryEntry extends via((f) => ({ name: f(String), score: f(Int, { default: 0 }) })) {}
ConstantRegistry.buildScalar("memoryEntry", MemoryEntry, { MemoryEntry });

class GrownMode extends enumOf("grownMode", ["list", "grid"] as const) {}
class GrownPart extends via((f) => ({ name: f(String), size: f(Int, { default: 3 }), notes: f([String]) })) {}
//? As the release after reads it: the entries of the one before hold `name` alone.
class GrownEntry extends via((f) => ({
  name: f(String),
  flag: f(Boolean, { default: false }),
  count: f(Int, { default: 0 }),
  ratio: f(Float, { default: 0.5 }),
  text: f(String, { default: "" }),
  mode: f(GrownMode, { default: "grid" }),
  at: f(Date, { default: () => dayjs(1_727_000_000_123) }),
  slug: f(String, { default: ((kept?: { name: string }) => `${kept?.name}-slug`) as never }),
  tags: f([String]),
  days: f([Int], { default: [1, 2] }),
  counts: f(Map, { of: Int, default: () => new Map([["a", 1]]) }),
  part: f(GrownPart),
  parts: f([GrownPart]),
  note: f(String).optional(),
  sums: f(Map, { of: Int }).optional(),
  spare: f(GrownPart).optional(),
  token: f.secret(String, { default: "seed" }),
})) {}
class GrownTree extends via((f) => ({
  part: f(GrownPart),
  parts: f([GrownPart]),
  byName: f(Map, { of: GrownPart }),
  listsByName: f(Map, { of: [GrownPart] as never }),
})) {}
class RequiredEntry extends via((f) => ({ name: f(String), late: f(String) })) {}
ConstantRegistry.buildScalar("grownPart", GrownPart, { GrownPart });
ConstantRegistry.buildScalar("grownEntry", GrownEntry, { GrownEntry });
ConstantRegistry.buildScalar("grownTree", GrownTree, { GrownTree });
ConstantRegistry.buildScalar("requiredEntry", RequiredEntry, { RequiredEntry });

class MemoryProbe extends adapt("memoryProbe", ({ memory }) => ({
  count: memory(Int, { default: 0 }),
  ratio: memory(Float),
  flag: memory(Boolean, { default: true }),
  label: memory(String),
  at: memory(Date),
  blob: memory(Any),
  entries: memory(Map, { of: MemoryEntry }),
  grown: memory(Map, { of: GrownEntry }),
  grownList: memory([GrownPart]),
  tree: memory(GrownTree),
  required: memory(Map, { of: RequiredEntry }),
})) {}

interface MemoryValue<T> {
  set(value: T): Promise<void>;
  get(): Promise<T>;
  delete(): Promise<void>;
  getDel(): Promise<T>;
  incr(by?: number): Promise<number>;
}
interface MemoryMap {
  set(key: string, value: unknown): Promise<void>;
  get(key: string): Promise<unknown>;
  getDel(key: string): Promise<unknown>;
  getOrInsert(key: string, value: unknown): Promise<unknown>;
  keys(): Promise<string[]>;
  entries(): Promise<[string, unknown][]>;
  clear(): Promise<void>;
}
interface MemoryProbeFields {
  count: MemoryValue<number>;
  ratio: MemoryValue<number>;
  flag: MemoryValue<boolean>;
  label: MemoryValue<string>;
  at: MemoryValue<unknown>;
  blob: MemoryValue<unknown>;
  entries: MemoryMap;
  grown: MemoryMap;
  grownList: MemoryValue<GrownPart[]>;
  tree: MemoryValue<GrownTree>;
  required: MemoryMap;
}

const memoryProbeOn = async (cache: CacheAdaptor) => {
  const registry = getDefaultInjectRegistry();
  const cacheCls = cache.constructor as unknown as Parameters<typeof registry.adaptor.set>[0];
  registry.adaptorRole.set(CacheAdaptorRole, cacheCls);
  registry.adaptor.set(cacheCls, cache as unknown as Parameters<typeof registry.adaptor.set>[1]);
  const probe = new MemoryProbe();
  await InjectInfo.resolveInjection(probe, MemoryProbe, registry, {});
  return probe as unknown as MemoryProbeFields;
};

const kinds = ConformanceEnv.cacheKinds("cache conformance");

for (const kind of kinds) {
  describe(`cache conformance (${kind})`, () => {
    let alpha: Awaited<ReturnType<typeof ConformanceEnv.openCache>>;
    let beta: Awaited<ReturnType<typeof ConformanceEnv.openCache>>;
    const topic = ConformanceEnv.uniqueName("conformance");

    beforeAll(async () => {
      alpha = await ConformanceEnv.openCache(kind);
      beta = await ConformanceEnv.openCache(kind);
    });
    afterAll(async () => {
      await alpha?.close();
      await beta?.close();
    });

    test("a string round-trips", async () => {
      await alpha.cache.set(topic, "string", "value");
      expect(await alpha.cache.get<string>(topic, "string")).toBe("value");
    });

    test("[C-1] a number round-trips as a number", async () => {
      await alpha.cache.set(topic, "number", 42);
      expect(await alpha.cache.get<number>(topic, "number")).toBe(42);
    });

    test("[C-2] a Buffer round-trips byte for byte", async () => {
      const bytes = Buffer.from([0xff, 0x00, 0xfe, 0x41]);
      await alpha.cache.set(topic, "buffer", bytes);
      const read = await alpha.cache.get<Buffer>(topic, "buffer");
      expect(Buffer.isBuffer(read) ? read.toString("hex") : read).toBe("ff00fe41");
    });

    test("[C-3] a JSON object round-trips", async () => {
      await alpha.cache.set(topic, "object", { a: 1 });
      expect(await alpha.cache.get(topic, "object")).toEqual({ a: 1 });
    });

    test("[C-3][A-1] an array round-trips (refresh session owner lists)", async () => {
      await alpha.cache.set(topic, "array", ["hash-a", "hash-b"]);
      expect(await alpha.cache.get(topic, "array")).toEqual(["hash-a", "hash-b"]);
    });

    test("[C-4] a missing key reads as undefined", async () => {
      expect(await alpha.cache.get(topic, "missing")).toBeUndefined();
    });

    test("a boolean, a Uint8Array and a string that starts with NUL round-trip", async () => {
      await alpha.cache.set(topic, "boolean", false);
      await alpha.cache.set(topic, "bytes", new Uint8Array([0, 1, 255]));
      await alpha.cache.set(topic, "nul", "\0n42");
      expect(await alpha.cache.get(topic, "boolean")).toBe(false);
      expect([...((await alpha.cache.get<Uint8Array>(topic, "bytes")) ?? [])]).toEqual([0, 1, 255]);
      expect(await alpha.cache.get(topic, "nul")).toBe("\0n42");
    });

    test("a value past its expireAt is gone", async () => {
      await alpha.cache.set(topic, "expired", "value", { expireAt: dayjs().subtract(1, "second") });
      expect((await alpha.cache.get(topic, "expired")) ?? undefined).toBeUndefined();
    });

    test("a value before its expireAt is kept", async () => {
      await alpha.cache.set(topic, "fresh", "value", { expireAt: dayjs().add(1, "minute") });
      expect(await alpha.cache.get<string>(topic, "fresh")).toBe("value");
    });

    test("delete removes a key", async () => {
      await alpha.cache.set(topic, "doomed", "value");
      await alpha.cache.delete(topic, "doomed");
      expect((await alpha.cache.get(topic, "doomed")) ?? undefined).toBeUndefined();
    });

    test("getDel hands a value to exactly one of two racing callers", async () => {
      await alpha.cache.set(topic, "code", { grant: "g-1" });
      const [first, second] = await Promise.all([alpha.cache.getDel(topic, "code"), alpha.cache.getDel(topic, "code")]);
      expect([first, second].filter(Boolean)).toEqual([{ grant: "g-1" }]);
      expect(await alpha.cache.get(topic, "code")).toBeUndefined();
    });

    test("getDel reads an expired value as missing", async () => {
      await alpha.cache.set(topic, "stale-code", "value", { expireAt: dayjs().subtract(1, "second") });
      expect(await alpha.cache.getDel(topic, "stale-code")).toBeUndefined();
    });

    test("setIfAbsent writes for exactly one caller, and again once the value expired", async () => {
      const results = await Promise.all(
        ["a", "b", "c"].map(
          async (value) => await alpha.cache.setIfAbsent(topic, "claim", value, { expireAt: dayjs().add(150, "ms") }),
        ),
      );
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await alpha.cache.setIfAbsent(topic, "claim", "late")).toBe(false);
      await Bun.sleep(200);
      expect(await alpha.cache.setIfAbsent(topic, "claim", "after")).toBe(true);
      expect(await alpha.cache.get(topic, "claim")).toBe("after");
    });

    test("incr counts every concurrent call and reads back as a number", async () => {
      const sums = await Promise.all(Array.from({ length: 40 }, async () => await alpha.cache.incr(topic, "hits")));
      expect([...sums].sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, idx) => idx + 1));
      expect(await alpha.cache.get<number>(topic, "hits")).toBe(40);
      expect(await alpha.cache.incr(topic, "hits", -10)).toBe(30);
    });

    test("incr gives a new counter its expireAt and leaves a live counter's own", async () => {
      expect(await alpha.cache.incr(topic, "window", 1, { expireAt: dayjs().add(150, "ms") })).toBe(1);
      expect(await alpha.cache.incr(topic, "window", 1, { expireAt: dayjs().add(1, "minute") })).toBe(2);
      await Bun.sleep(200);
      expect(await alpha.cache.incr(topic, "window", 1, { expireAt: dayjs().add(1, "minute") })).toBe(1);
    });

    test("incr counts on from a number written as text, and leaves any other value as it was", async () => {
      await alpha.cache.set(topic, "text-count", "5");
      expect(await alpha.cache.incr(topic, "text-count")).toBe(6);
      await alpha.cache.hset(topic, "counted-map", "text-count", "5");
      expect(await alpha.cache.hincr(topic, "counted-map", "text-count")).toBe(6);

      const values = { word: "hello", json: { n: 1 }, flag: true, bytes: Buffer.from("7") };
      for (const [name, value] of Object.entries(values)) {
        await alpha.cache.set(topic, `held-${name}`, value);
        await expect(alpha.cache.incr(topic, `held-${name}`)).rejects.toThrow("not a number");
        expect(await alpha.cache.get(topic, `held-${name}`)).toEqual(value);
        await alpha.cache.hset(topic, "held", name, value);
        await expect(alpha.cache.hincr(topic, "held", name)).rejects.toThrow("not a number");
        expect(await alpha.cache.hget(topic, "held", name)).toEqual(value);
      }

      const lapsed = { expireAt: dayjs().subtract(1, "second") };
      await alpha.cache.set(topic, "lapsed-word", "hello", lapsed);
      expect(await alpha.cache.incr(topic, "lapsed-word")).toBe(1);
      await alpha.cache.hset(topic, "lapsed", "word", "hello", lapsed);
      expect(await alpha.cache.hincr(topic, "lapsed", "word")).toBe(1);
    });

    test("a lease belongs to one owner until it is released or lapses", async () => {
      expect(await alpha.cache.acquireLease(topic, "lease", "owner-a", 5_000)).toBe(true);
      expect(await alpha.cache.acquireLease(topic, "lease", "owner-b", 5_000)).toBe(false);
      expect(await alpha.cache.acquireLease(topic, "lease", "owner-a", 5_000)).toBe(true);
      expect(await alpha.cache.renewLease(topic, "lease", "owner-b", 5_000)).toBe(false);
      await alpha.cache.releaseLease(topic, "lease", "owner-b");
      expect(await alpha.cache.acquireLease(topic, "lease", "owner-b", 5_000)).toBe(false);
      expect(await alpha.cache.renewLease(topic, "lease", "owner-a", 5_000)).toBe(true);
      await alpha.cache.releaseLease(topic, "lease", "owner-a");
      expect(await alpha.cache.acquireLease(topic, "lease", "owner-b", 5_000)).toBe(true);
    });

    test("a lapsed lease passes to the next owner and cannot be renewed by the last", async () => {
      expect(await alpha.cache.acquireLease(topic, "short-lease", "owner-a", 100)).toBe(true);
      await Bun.sleep(150);
      expect(await alpha.cache.acquireLease(topic, "short-lease", "owner-b", 5_000)).toBe(true);
      expect(await alpha.cache.renewLease(topic, "short-lease", "owner-a", 5_000)).toBe(false);
    });

    test("a lease takes a time that is no whole number of milliseconds", async () => {
      expect(await alpha.cache.acquireLease(topic, "third-of-a-lease", "owner-a", 10_000 / 3)).toBe(true);
      expect(await alpha.cache.renewLease(topic, "third-of-a-lease", "owner-a", 10_000 / 3)).toBe(true);
      expect(await alpha.cache.acquireLease(topic, "third-of-a-lease", "owner-b", 10_000 / 3)).toBe(false);
    });

    test("a hash field keeps its value's type", async () => {
      await alpha.cache.hset(topic, "typed", "count", 3);
      await alpha.cache.hset(topic, "typed", "session", { id: "s-1" });
      expect(await alpha.cache.hget(topic, "typed", "count")).toBe(3);
      expect(Object.fromEntries(await alpha.cache.hentries(topic, "typed"))).toEqual({
        count: 3,
        session: { id: "s-1" },
      });
    });

    test("hgetDel hands a field to exactly one of two racing callers, and reads an expired one as missing", async () => {
      await alpha.cache.hset(topic, "grants", "code-1", { grant: "g-1" });
      await alpha.cache.hset(topic, "grants", "stale", "value", { expireAt: dayjs().subtract(1, "second") });
      const taken = await Promise.all([
        alpha.cache.hgetDel(topic, "grants", "code-1"),
        alpha.cache.hgetDel(topic, "grants", "code-1"),
      ]);
      expect(taken.filter(Boolean)).toEqual([{ grant: "g-1" }]);
      expect(await alpha.cache.hgetDel(topic, "grants", "stale")).toBeUndefined();
      expect(await alpha.cache.hkeys(topic, "grants")).toEqual([]);
    });

    test("hsetIfAbsent writes a field for exactly one caller, and again once it expired", async () => {
      const results = await Promise.all(
        ["a", "b"].map(
          async (value) =>
            await alpha.cache.hsetIfAbsent(topic, "claims", "field", value, { expireAt: dayjs().add(1, "minute") }),
        ),
      );
      expect(results.filter(Boolean)).toHaveLength(1);
      const brief = { expireAt: dayjs().add(150, "ms") };
      expect(await alpha.cache.hsetIfAbsent(topic, "claims", "brief", "before", brief)).toBe(true);
      await Bun.sleep(200);
      expect(await alpha.cache.hsetIfAbsent(topic, "claims", "brief", "after")).toBe(true);
      expect(await alpha.cache.hget(topic, "claims", "brief")).toBe("after");
    });

    test("hincr counts every concurrent call, and a field it creates takes the expiry", async () => {
      const sums = await Promise.all(
        Array.from(
          { length: 20 },
          async () => await alpha.cache.hincr(topic, "counters", "ip-1", 1, { expireAt: dayjs().add(1, "minute") }),
        ),
      );
      expect([...sums].sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, idx) => idx + 1));
      expect(await alpha.cache.hget(topic, "counters", "ip-1")).toBe(20);
      expect(await alpha.cache.hincr(topic, "counters", "ip-2", 5, { expireAt: dayjs().add(150, "ms") })).toBe(5);
      await Bun.sleep(200);
      expect(await alpha.cache.hincr(topic, "counters", "ip-2")).toBe(1);
    });

    test("hash fields keep their own expiry and list without the expired ones", async () => {
      await alpha.cache.hset(topic, "hash", "live", "a", { expireAt: dayjs().add(1, "minute") });
      await alpha.cache.hset(topic, "hash", "dead", "b", { expireAt: dayjs().subtract(1, "second") });
      await alpha.cache.hset(topic, "hash", "forever", "c");
      expect(await alpha.cache.hget<string>(topic, "hash", "live")).toBe("a");
      expect((await alpha.cache.hget(topic, "hash", "dead")) ?? undefined).toBeUndefined();
      expect((await alpha.cache.hkeys(topic, "hash")).sort((a, b) => a.localeCompare(b))).toEqual(["forever", "live"]);
      expect(Object.fromEntries(await alpha.cache.hentries<string>(topic, "hash"))).toEqual({
        forever: "c",
        live: "a",
      });
      await alpha.cache.hdelete(topic, "hash", "live");
      expect(await alpha.cache.hkeys(topic, "hash")).toEqual(["forever"]);
      await alpha.cache.hclear(topic, "hash");
      expect(await alpha.cache.hkeys(topic, "hash")).toEqual([]);
    });

    test.skipIf(kind === "solid")("a hash nobody touches again ends with its last field", async () => {
      const redis = (alpha.cache as unknown as RedisCache).getClient();
      const lifeOf = async (key: string) => {
        const [hashKey = ""] = (await redis.keys(`*:${key}}`)).filter((name) => name.includes(topic));
        return [await redis.pttl(hashKey), await redis.pttl(`${hashKey}:__ttl`)];
      };
      const inMinutes = (minutes: number) => ({ expireAt: dayjs().add(minutes, "minute") });
      await alpha.cache.hset(topic, "once", "a", 1, inMinutes(3));
      await alpha.cache.hset(topic, "once", "b", 1, inMinutes(1));
      for (const ms of await lifeOf("once")) expect(Math.abs(ms - 180_000)).toBeLessThan(10_000);
      expect(await alpha.cache.hsetIfAbsent(topic, "once", "c", 1, inMinutes(5))).toBe(true);
      for (const ms of await lifeOf("once")) expect(Math.abs(ms - 300_000)).toBeLessThan(10_000);
      await alpha.cache.hincr(topic, "counted", "a", 1, inMinutes(2));
      for (const ms of await lifeOf("counted")) expect(Math.abs(ms - 120_000)).toBeLessThan(10_000);

      await alpha.cache.hset(topic, "once", "kept", 1);
      expect(await lifeOf("once")).toEqual([-1, -1]);
      await alpha.cache.hdelete(topic, "once", "kept");
      expect((await alpha.cache.hkeys(topic, "once")).length).toBe(3);
      for (const ms of await lifeOf("once")) expect(ms).toBeGreaterThan(200_000);
    });

    test("[C-5] another app's cache does not see this app's keys", async () => {
      await alpha.cache.set(topic, "private", "alpha-only");
      expect((await beta.cache.get(topic, "private")) ?? undefined).toBeUndefined();
    });

    describe("memory()", () => {
      let probe: MemoryProbeFields;
      beforeAll(async () => {
        probe = await memoryProbeOn(alpha.cache);
      });
      afterEach(async () => {
        for (const field of [probe.count, probe.ratio, probe.flag, probe.label, probe.at, probe.blob])
          await field.delete();
        await probe.entries.clear();
      });

      test("scalars round-trip", async () => {
        await probe.count.set(42);
        await probe.ratio.set(0.25);
        await probe.flag.set(false);
        await probe.label.set("hello");
        expect(await probe.count.get()).toBe(42);
        expect(await probe.ratio.get()).toBe(0.25);
        expect(await probe.flag.get()).toBe(false);
        expect(await probe.label.get()).toBe("hello");
      });

      test("an unset value reads as its default", async () => {
        expect(await probe.count.get()).toBe(0);
        expect(await probe.flag.get()).toBe(true);
      });

      test("[R-5] a Date keeps its milliseconds", async () => {
        await probe.at.set(dayjs(1_727_000_000_123));
        expect(dayjs((await probe.at.get()) as never).valueOf()).toBe(1_727_000_000_123);
      });

      test("[R-4] an Any value round-trips", async () => {
        await probe.blob.set({ nested: { list: [1, 2] } });
        expect(await probe.blob.get()).toEqual({ nested: { list: [1, 2] } });
      });

      test("a counter increments atomically and a value is consumed once", async () => {
        await Promise.all(Array.from({ length: 10 }, async () => await probe.count.incr()));
        expect(await probe.count.get()).toBe(10);
        await probe.label.set("once");
        const taken = await Promise.all([probe.label.getDel(), probe.label.getDel()]);
        expect(taken.filter((value) => value !== null)).toEqual(["once"]);
      });

      test("racing getOrInsert calls all read the first value written", async () => {
        const values = await Promise.all(
          ["first", "second", "third"].map(
            async (name) => await probe.entries.getOrInsert("slot", new MemoryEntry().set({ name, score: 1 })),
          ),
        );
        const stored = (await probe.entries.get("slot")) as MemoryEntry;
        expect(values.map((value) => (value as MemoryEntry).name)).toEqual([stored.name, stored.name, stored.name]);
        expect(await probe.entries.getDel("slot")).toMatchObject({ name: stored.name });
        expect(await probe.entries.get("slot")).toBeUndefined();
      });

      test("a Map of models round-trips and lists its entries", async () => {
        await probe.entries.set("a", new MemoryEntry().set({ name: "first", score: 3 }));
        expect(await probe.entries.get("a")).toMatchObject({ name: "first", score: 3 });
        expect(await probe.entries.keys()).toEqual(["a"]);
      });

      describe("a value kept before its scalar gained a field", () => {
        const memoryTopic = "akan:memory:memoryProbe";
        const keepEntry = async (field: "grown" | "required", key: string, value: object) => {
          await alpha.cache.hset(memoryTopic, field, key, JSON.stringify(value));
        };
        afterEach(async () => {
          await Promise.all([
            probe.grown.clear(),
            probe.required.clear(),
            probe.grownList.delete(),
            probe.tree.delete(),
          ]);
        });

        test("reads each field it lacks as the field's default, and a list as an empty one", async () => {
          await keepEntry("grown", "old", { name: "first" });
          const { at, ...kept } = (await probe.grown.get("old")) as GrownEntry;
          const { at: _at, name: _name, slug: _slug, token: _token, ...fresh } = new GrownEntry();
          expect(kept).toEqual({ ...fresh, name: "first", slug: "first-slug", token: "seed" } as never);
          expect(kept).toMatchObject({
            flag: false,
            count: 0,
            ratio: 0.5,
            text: "",
            mode: "grid",
            tags: [],
            parts: [],
          });
          expect(kept).toMatchObject({
            days: [1, 2],
            counts: new Map([["a", 1]]),
            note: null,
            sums: null,
            spare: null,
          });
          expect(kept.part).toBeInstanceOf(GrownPart);
          expect(at.valueOf()).toBe(1_727_000_000_123);
          expect(await probe.grown.entries()).toEqual([["old", expect.any(GrownEntry)]]);
          expect(await probe.grown.getDel("old")).toMatchObject({ name: "first", flag: false });
        });

        test("reads a null as the default where the field was optional before, and keeps one where it still is", async () => {
          await keepEntry("grown", "old", { name: "first", flag: null, tags: null, note: null, text: null });
          expect(await probe.grown.get("old")).toMatchObject({ flag: false, tags: [], note: null, text: null });
        });

        test("hands two reads no list or map that they share", async () => {
          await keepEntry("grown", "old", { name: "first" });
          const [one, other] = (await Promise.all([probe.grown.get("old"), probe.grown.get("old")])) as GrownEntry[];
          one?.days.push(3);
          one?.counts.set("b", 2);
          expect(other).toMatchObject({ days: [1, 2], counts: new Map([["a", 1]]) });
          expect(await probe.grown.get("old")).toMatchObject({ days: [1, 2], counts: new Map([["a", 1]]) });
        });

        test("fills a scalar inside a scalar, a list or a map as well", async () => {
          const old = { name: "a" };
          const filled = { name: "a", size: 3, notes: [] };
          const tree = { part: old, parts: [old], byName: { x: old }, listsByName: { x: [old] } };
          await alpha.cache.set(memoryTopic, "tree", JSON.stringify(tree));
          await alpha.cache.set(memoryTopic, "grownList", JSON.stringify([old, { ...filled, size: 5 }]));
          const readTree = await probe.tree.get();
          expect(readTree.byName.get("x")).toBeInstanceOf(GrownPart);
          expect(JSON.parse(JSON.stringify(ConstantRegistry.serialize(GrownTree, readTree)))).toEqual({
            part: filled,
            parts: [filled],
            byName: { x: filled },
            listsByName: { x: [filled] },
          });
          expect(await probe.grownList.get()).toMatchObject([filled, { ...filled, size: 5 }]);
        });

        test("is refused by the memory's name where a required field declares no default", async () => {
          await keepEntry("required", "old", { name: "first" });
          const refusal =
            'A value in memory "required" of "memoryProbe" cannot be read. Missing value for "late" (String)';
          await expect(probe.required.get("old")).rejects.toThrow(refusal);
          await expect(probe.required.entries()).rejects.toThrow(refusal);
          await keepEntry("required", "old", { name: "first", late: "now" });
          expect(await probe.required.get("old")).toMatchObject({ name: "first", late: "now" });
        });

        test("reads back what is written now, an optional map without a value too", async () => {
          const written = new GrownEntry({
            name: "new",
            flag: true,
            tags: ["a"],
            counts: new Map([["z", 9]]),
          } as never);
          await probe.grown.set("new", written);
          expect(await probe.grown.get("new")).toEqual(written);
        });
      });
    });
  });
}
