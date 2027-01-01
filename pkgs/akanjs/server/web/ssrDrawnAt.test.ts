import { expect, spyOn, test } from "bun:test";
import path from "node:path";
import { Logger } from "akanjs/common";
import { createRequestStore } from "../../fetch/requestStorage";
import { until } from "../../test/until";
import { encodedBodyResponse } from "../contentEncoding";
import { AppInfo } from "../ops/appInfo";
import { type HtmlCacheEntry, HtmlResultCache } from "./htmlResultCache";
import { SsrFromRscRenderer } from "./ssrFromRscRenderer";

const probeId = "/now-probe.js";
const probePath = path.join(import.meta.dir, "ssrDrawnAt.fixture.tsx");
const ssrManifest = {
  moduleLoading: null,
  moduleMap: { [probeId]: { NowProbe: { id: probePath, chunks: [probePath, probePath], name: "NowProbe" } } },
};
const encoder = new TextEncoder();
const flight = (label: string) =>
  new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(
        encoder.encode(
          `1:"$Sreact.suspense"\n3:I["${probeId}",[],"NowProbe",1]\n0:["$","html",null,{"children":[["$","head","head",{}],["$","body","body",{"children":[["$","$L3","shell",{"label":"shell"}],["$","$1","late",{"fallback":"wait","children":"$L2"}]]}]]}]\n`,
        ),
      );
      await Bun.sleep(40);
      controller.enqueue(encoder.encode(`2:["$","$L3",null,{"label":"${label}","suspendMs":40}]\n`));
      controller.close();
    },
  });

const draw = async (href: string) => {
  const request = new Request(`https://example.test${href}`);
  const requestStore = createRequestStore(request);
  const stream = await new SsrFromRscRenderer().render({
    request,
    requestStore,
    rscStream: flight(href),
    ssrManifest,
    bootstrapModules: ["/client.js"],
  });
  return { request, requestStore, stream };
};
const momentsOf = (html: string) => {
  const [, data = "{}"] = /<script type="application\/json" data-akan-boot>(.*?)<\/script>/.exec(html) ?? [];
  const { drawnAt, builtAt } = JSON.parse(data) as { drawnAt?: number; builtAt?: number };
  return { drawnAt, builtAt, texts: [...html.matchAll(/<b>(\d+)<\/b>/g)].map(([, at]) => Number(at)) };
};

test("a page holds the moment it was drawn at, which its client components drew by, a late one too", async () => {
  const before = Date.now();
  const { stream } = await draw("/en/now");
  const shellAt = Date.now();
  const { drawnAt = 0, texts } = momentsOf(await new Response(stream).text());
  expect(drawnAt).toBeWithin(before, shellAt + 1);
  expect(texts).toEqual([drawnAt, drawnAt]);
});

test("a page holds when the build that drew it was made, where a build did", async () => {
  const builtAt = spyOn(AppInfo, "builtAt");
  for (const at of [1_798_776_686_315, undefined]) {
    builtAt.mockReturnValue(at);
    expect(momentsOf(await new Response((await draw("/en/built")).stream).text()).builtAt).toBe(at);
  }
  builtAt.mockRestore();
});

test("a page that draws by it is kept by the cache, with the moment of its own", async () => {
  const cache = new HtmlResultCache({ prodMode: true, devRegistry: false });
  const { request, requestStore, stream } = await draw("/en/kept");
  const entry = cache.entryFor(request, new URL(request.url), false).entry as HtmlCacheEntry;
  const stored = cache.storeWhileStreaming(stream, {
    entry,
    pathname: "/en/kept",
    lateControl: Promise.resolve(null),
    cacheState: Promise.resolve({ cacheable: true }),
    hostRequestStore: requestStore,
    logger: new Logger("SsrDrawnAtTest"),
  });
  const first = await new Response(stored).text();
  const kept = await until(() => cache.get(entry), 10_000, 1);
  const replay = momentsOf(await encodedBodyResponse(request, kept.body, { headers: new Headers() }).text());
  expect(replay).toEqual(momentsOf(first));
  expect(replay.texts).toEqual([replay.drawnAt, replay.drawnAt] as number[]);
  cache.dispose();
});
