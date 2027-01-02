import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { adapt, CacheAdaptorRole, getDefaultInjectRegistry, getDefaultLiveRegistry } from "akanjs/service";
import { ConformanceEnv } from "../test/conformance";
import { buildEndpoint } from "./endpointInfo";
import { EndpointRateLimit } from "./endpointRateLimit";
import { Public } from "./guards";
import { SignalContext } from "./signalContext";

//? One window for the whole test, whenever it runs.
const rateLimit = { calls: 3, windowMs: 100 * 365 * 86_400_000 };

for (const kind of ConformanceEnv.cacheKinds("endpoint rate limit conformance"))
  describe(`endpoint rate limit conformance (${kind})`, () => {
    type Opened = Awaited<ReturnType<typeof ConformanceEnv.openCache>>;
    const servers: Opened[] = [];
    const adaptor = new (adapt("endpointRateLimitConformance"))();
    const endpointInfo = buildEndpoint.query(Boolean, { guards: [Public], rateLimit }).exec(() => true);

    beforeAll(async () => {
      const app = ConformanceEnv.uniqueName("limited");
      const first = await ConformanceEnv.openCache(kind, { app });
      servers.push(first, kind === "redis" ? await ConformanceEnv.openCache(kind, { app }) : first);
      SignalContext.setHttpPeerResolver(() => ({ address: "198.51.100.1", port: 40_000 }));
    });
    afterAll(async () => {
      SignalContext.setHttpPeerResolver(null);
      EndpointRateLimit.reset();
      for (const opened of new Set(servers)) await opened.close();
    });

    const isAdmitted = async ({ cache }: Opened, asksOwnFields?: () => boolean) => {
      const registry = getDefaultInjectRegistry();
      registry.adaptor.set(CacheAdaptorRole as never, cache as never);
      const request = { url: "http://localhost/rows", headers: new Headers(), params: {} } as unknown as Bun.BunRequest;
      const context = new SignalContext("rows", request, {
        ...{ endpointInfo, adaptor, registry, env: {} as never, live: getDefaultLiveRegistry(), middleware: new Map() },
      });
      const refusal = await EndpointRateLimit.admit(context, "ip", asksOwnFields)?.catch((error: unknown) => error);
      if (refusal) expect(refusal).toMatchObject({ statusCode: 429 });
      return !refusal;
    };

    test("servers draw on one budget for a list and on another for its reader's own fields", async () => {
      const [first, second] = servers;
      const asksOwn = () => true;
      expect([await isAdmitted(first, asksOwn), await isAdmitted(second, asksOwn)]).toEqual([true, true]);
      //? An older server takes such a request for the list's.
      expect([await isAdmitted(second), await isAdmitted(first)]).toEqual([true, true]);
      expect([await isAdmitted(second, asksOwn), await isAdmitted(first, asksOwn)]).toEqual([true, false]);
      expect([await isAdmitted(first), await isAdmitted(second)]).toEqual([true, false]);
    });
  });
