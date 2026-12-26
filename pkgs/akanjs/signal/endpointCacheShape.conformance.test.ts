import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Int } from "akanjs/base";
import { type ConstantFieldTypeInput, ConstantRegistry, via } from "akanjs/constant";
import {
  adapt,
  CacheAdaptorRole,
  EndpointCacheKeys,
  getDefaultInjectRegistry,
  getDefaultLiveRegistry,
} from "akanjs/service";
import { ConformanceEnv } from "../test/conformance";
import { EndpointCacheBudget } from "./endpointCacheBudget";
import { buildEndpoint } from "./endpointInfo";
import { Public } from "./guards";
import { SignalContext } from "./signalContext";
import { TaggedJson } from "./TaggedJson";

class ShownBefore extends via((f) => ({ name: f(String), seats: f(Int) })) {}
class ShownAfter extends via((f) => ({
  name: f(String),
  seats: f(Int),
  isOpen: f(Boolean),
  floor: f(Int, { default: 1 }),
})) {}
class ShownAgain extends via((f) => ({ seats: f(Int), name: f(String) })) {}
ConstantRegistry.buildScalar("shownBefore", ShownBefore, { ShownBefore });
ConstantRegistry.buildScalar("shownAfter", ShownAfter, { ShownAfter });
ConstantRegistry.buildScalar("shownAgain", ShownAgain, { ShownAgain });

const before = { name: "hall", seats: 40 };
const after = { name: "hall", seats: 40, isOpen: true, floor: 3 };

for (const kind of ConformanceEnv.cacheKinds("endpoint cache shape conformance")) {
  describe(`endpoint cache shape conformance (${kind})`, () => {
    let opened: Awaited<ReturnType<typeof ConformanceEnv.openCache>>;
    let endpoint: string;
    let runs: string[];
    const adaptor = new (adapt("endpointCacheShapeTest"))();
    const warn = spyOn(adaptor.logger, "warn").mockImplementation(() => undefined);

    beforeAll(async () => {
      opened = await ConformanceEnv.openCache(kind);
    });
    afterAll(async () => {
      warn.mockRestore();
      await opened?.close();
    });
    beforeEach(() => {
      endpoint = ConformanceEnv.uniqueName("show");
      runs = [];
      warn.mockClear();
      EndpointCacheBudget.reset();
    });

    /** One version of the app: what a caller of the endpoint is sent by a server that runs it. */
    const serverOf = (version: string, ref: object, answer: () => object) => {
      const info = buildEndpoint
        .query(ref as ConstantFieldTypeInput, { guards: [Public], cache: 60_000 })
        .search("q", String)
        .exec(() => {
          runs.push(version);
          return answer() as never;
        });
      return async (q = "a") => {
        const registry = getDefaultInjectRegistry();
        registry.adaptor.set(CacheAdaptorRole as never, opened.cache as never);
        const request = { url: `http://localhost/show?q=${q}`, headers: new Headers(), params: {} };
        const context = new SignalContext(endpoint, request as unknown as Bun.BunRequest, {
          endpointInfo: info,
          adaptor,
          registry,
          env: {} as never,
          live: getDefaultLiveRegistry(),
          middleware: new Map(),
        });
        await context.init();
        return await ((await context.exec()) as Response).json();
      };
    };
    const storedAt = async (q = "a") => {
      const { key, stored } = await EndpointCacheKeys.read(
        opened.cache,
        await EndpointCacheKeys.entryKey(opened.cache, endpoint, [q]),
      );
      return { key, stored };
    };

    test.each(["a plain object", "a model instance"])(
      "an answer of the shape before a deploy is a miss, when %s was kept",
      async (form) => {
        const isPlain = form === "a plain object";
        const old = serverOf("old", ShownBefore, () => (isPlain ? before : new ShownBefore(before)));
        const now = serverOf("now", ShownAfter, () => (isPlain ? after : new ShownAfter(after)));
        expect(await old()).toEqual(before);
        expect([await now(), await now()]).toEqual([after, after]);
        expect(runs).toEqual(["old", "now"]);
        expect(warn).not.toHaveBeenCalled();
      },
    );

    test("servers of both shapes at once each answer their own, whoever asked first", async () => {
      const old = serverOf("old", ShownBefore, () => new ShownBefore(before));
      const now = serverOf("now", ShownAfter, () => new ShownAfter(after));
      for (const [q, first, second] of [
        ["a", old, now],
        ["b", now, old],
      ] as const) {
        runs.length = 0;
        for (const ask of [first, second, first, second]) expect(await ask(q)).toEqual(ask === old ? before : after);
        //? Four of four: each found the other's answer in the place and put its own there.
        expect(runs).toHaveLength(4);
        expect(await second(q)).toEqual(second === old ? before : after);
        expect(runs).toHaveLength(4);
      }
      expect(warn).not.toHaveBeenCalled();
    });

    test("an answer dropped by a server of one shape is dropped for the other", async () => {
      const seats = { now: 40 };
      const old = serverOf("old", ShownBefore, () => ({ ...before, seats: seats.now }));
      const now = serverOf("now", ShownAfter, () => ({ ...after, seats: seats.now }));
      for (const [first, second] of [
        [old, now],
        [now, old],
      ] as const) {
        await first();
        seats.now += 1;
        await EndpointCacheKeys.invalidate(opened.cache, endpoint, ["a"]);
        expect(await second()).toMatchObject({ seats: seats.now });
        expect(await first()).toMatchObject({ seats: seats.now });
      }
    });

    test("a drop that comes while an answer of the other shape is put aside still holds", async () => {
      const old = serverOf("old", ShownBefore, () => before);
      const now = serverOf("now", ShownAfter, () => after);
      await old();
      const key = await EndpointCacheKeys.entryKey(opened.cache, endpoint, ["a"]);
      const release = opened.cache.releaseLease.bind(opened.cache);
      const putAside = spyOn(opened.cache, "releaseLease").mockImplementation(async (topic, at, held) => {
        await EndpointCacheKeys.invalidate(opened.cache, endpoint, ["a"]);
        await release(topic, at, held);
      });
      try {
        expect(await now()).toEqual(after);
      } finally {
        putAside.mockRestore();
      }
      expect(await opened.cache.get<string>(EndpointCacheKeys.topic, key)).toStartWith("dropped:");
      expect([await now(), await now()]).toEqual([after, after]);
      expect(runs).toEqual(["old", "now", "now"]);
    });

    test("a deploy that leaves the shape as it was keeps the answers", async () => {
      await serverOf("old", ShownBefore, () => before)();
      expect(await serverOf("now", ShownAgain, () => before)()).toEqual(before);
      expect(runs).toEqual(["old"]);
    });

    test("an answer kept by 4.0.2, which names no shape, is a miss, and 4.0.2 takes none of ours", async () => {
      const now = serverOf("now", ShownAfter, () => after);
      const { key } = await storedAt();
      await opened.cache.set(EndpointCacheKeys.topic, key, TaggedJson.stringify(before));
      expect([await now(), await now()]).toEqual([after, after]);
      expect(runs).toEqual(["now"]);
      expect(warn).not.toHaveBeenCalled();
      const { stored } = await storedAt();
      expect(() => TaggedJson.parse(stored as string, { ref: ShownAfter, arrDepth: 0 })).toThrow();
    });

    test("an entry that is no answer at all is still said, and replaced", async () => {
      const now = serverOf("now", ShownAfter, () => after);
      await now();
      const { key, stored } = await storedAt();
      for (const broken of ["not an answer", (stored as string).slice(0, -5)]) {
        warn.mockClear();
        await opened.cache.set(EndpointCacheKeys.topic, key, broken);
        expect([await now(), await now()]).toEqual([after, after]);
        expect(warn.mock.calls.map(([message]) => message as string)).toEqual([
          expect.stringContaining(`Cache read failed for ${endpoint}`),
        ]);
      }
      expect(runs).toHaveLength(3);
    });

    test("a cached answer that cannot be sent is refused as before", async () => {
      const now = serverOf("now", ShownAfter, () => before);
      for (let call = 0; call < 2; call++) await expect(now()).rejects.toThrow(`Missing value for "isOpen"`);
    });
  });
}
