import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { adapt, CacheAdaptorRole, getDefaultInjectRegistry, getDefaultLiveRegistry } from "akanjs/service";
import { ConformanceEnv } from "../test/conformance";
import { EndpointCacheBudget } from "./endpointCacheBudget";
import { buildEndpoint } from "./endpointInfo";
import { Public } from "./guards";
import { SignalContext } from "./signalContext";

const lifeMs = 60_000;
const budgetEnv = ["AKAN_ENDPOINT_CACHE_MAX_BYTES", "AKAN_ENDPOINT_CACHE_MAX_ANSWER_BYTES"] as const;

for (const kind of ConformanceEnv.cacheKinds("endpoint cache budget conformance")) {
  describe(`endpoint cache budget conformance (${kind})`, () => {
    let opened: Awaited<ReturnType<typeof ConformanceEnv.openCache>>;
    let endpoint: string;
    let runs: string[];
    const adaptor = new (adapt("endpointCacheBudgetTest"))();
    const warn = spyOn(adaptor.logger, "warn");

    beforeAll(async () => {
      opened = await ConformanceEnv.openCache(kind);
    });
    afterAll(async () => {
      warn.mockRestore();
      await opened?.close();
    });
    beforeEach(() => {
      //? The middle of a lifetime, so none of these ends in the next one.
      setSystemTime((Math.ceil(Date.now() / lifeMs) + 0.25) * lifeMs);
      endpoint = ConformanceEnv.uniqueName("look");
      runs = [];
      warn.mockClear();
      EndpointCacheBudget.reset();
      for (const name of budgetEnv) delete process.env[name];
    });
    afterEach(() => {
      setSystemTime();
      for (const name of budgetEnv) delete process.env[name];
    });

    const info = buildEndpoint
      .query(String, { guards: [Public], cache: lifeMs })
      .search("q", String)
      .exec((q) => {
        runs.push(q as string);
        return `${q as string}:${"x".repeat(Number((q as string).split("*")[1] ?? 1_000))}`;
      });
    const look = async (q: string) => {
      const registry = getDefaultInjectRegistry();
      registry.adaptor.set(CacheAdaptorRole as never, opened.cache as never);
      const request = { url: `http://localhost/look?q=${encodeURIComponent(q)}`, headers: new Headers(), params: {} };
      const context = new SignalContext(endpoint, request as unknown as Bun.BunRequest, {
        endpointInfo: info,
        adaptor,
        registry,
        env: {} as never,
        live: getDefaultLiveRegistry(),
        middleware: new Map(),
      });
      await context.init();
      return await context.exec();
    };
    const restarted = () => EndpointCacheBudget.reset();
    const storedOf = async (names: string[]) => {
      runs.length = 0;
      for (const name of names) await look(name);
      return names.filter((name) => !runs.includes(name));
    };

    test("an endpoint stores no more than its bytes within one lifetime, and answers the rest as before", async () => {
      process.env.AKAN_ENDPOINT_CACHE_MAX_BYTES = "16000";
      const names = Array.from({ length: 40 }, (_, at) => `n${at}`);
      for (const name of names) expect(await look(name)).toMatchObject({ status: 200 });
      expect(runs).toEqual(names);
      const stored = await storedOf(names);
      expect(stored.length).toBeGreaterThanOrEqual(10);
      expect(stored.length).toBeLessThanOrEqual(18);
      expect(stored).toEqual(names.slice(0, stored.length));
      expect(warn.mock.calls.map(([line]) => String(line))).toEqual([
        expect.stringMatching(
          /have taken 16000 bytes in the cache, all one endpoint may .*AKAN_ENDPOINT_CACHE_MAX_BYTES/,
        ),
      ]);
    });

    test("servers that share the cache count together, and the next lifetime starts at nothing", async () => {
      process.env.AKAN_ENDPOINT_CACHE_MAX_BYTES = "16000";
      const names = Array.from({ length: 40 }, (_, at) => `n${at}`);
      for (const name of names) {
        if (!(names.indexOf(name) % 5)) restarted();
        await look(name);
      }
      expect((await storedOf(names)).length).toBeLessThan(35);
      setSystemTime(Date.now() + lifeMs);
      await look("later");
      expect(await storedOf(["later"])).toEqual(["later"]);
    });

    test("an answer larger than one may be is not stored, and says so once", async () => {
      process.env.AKAN_ENDPOINT_CACHE_MAX_ANSWER_BYTES = "5000";
      for (const name of ["a*6000", "b*6000", "c*4000"]) await look(name);
      expect(await storedOf(["a*6000", "b*6000", "c*4000"])).toEqual(["c*4000"]);
      expect(warn.mock.calls.map(([line]) => String(line))).toEqual([
        expect.stringMatching(/takes 6\d\d\d bytes in the cache, more than the 5000 one may/),
      ]);
    });

    test("neither is met by an ordinary endpoint, which asks the cache for nothing more", async () => {
      const incr = spyOn(opened.cache, "incr");
      const names = Array.from({ length: 200 }, (_, at) => `n${at}`);
      for (const name of names) await look(name);
      expect(await storedOf(names)).toEqual(names);
      expect(incr).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
      incr.mockRestore();
    });
  });
}
