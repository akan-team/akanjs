import { expect, test } from "bun:test";
import { Logger } from "akanjs/common";
import { cookies, createRequestStore, headers, requestStorage } from "akanjs/fetch";
import { until } from "../../test/until";
import { HtmlResultCache } from "./htmlResultCache";

const url = new URL("https://example.test/en/last");
const textOf = async (cache: HtmlResultCache, read: () => string) => {
  const request = new Request(url, { headers: { cookie: "_ga=one", "user-agent": "one" } });
  const { entry } = cache.entryFor(request, url, false);
  if (!entry) throw new Error("a visitor with an analytics cookie is answered from the cache");
  const hostRequestStore = createRequestStore(request);
  const page = new ReadableStream<Uint8Array>({
    async start(controller) {
      await Bun.sleep(1);
      const text = requestStorage?.run(hostRequestStore, read);
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
  const drawn = cache.storeWhileStreaming(page, {
    entry,
    pathname: url.pathname,
    lateControl: Promise.resolve(null),
    cacheState: Promise.resolve({ cacheable: true }),
    hostRequestStore,
    logger: new Logger("test"),
  });
  return await new Response(drawn).text();
};

test.each([
  ["a cookie", () => `seen by ${cookies().get("_ga")?.value}`],
  ["a header", () => `seen by ${headers().get("user-agent")}`],
])("a page that reads %s once its shell is out is not kept", async (_, read) => {
  const cache = new HtmlResultCache({ prodMode: true, devRegistry: false });
  try {
    expect(await textOf(cache, read)).toBe("seen by one");
    await until(() => cache.entryFor(new Request(url), url, false).entry === null);
    expect(cache.metrics().httpHtmlCacheEntries).toBe(0);
  } finally {
    cache.dispose();
  }
});

test("a page that reads nothing of its visitor is kept", async () => {
  const cache = new HtmlResultCache({ prodMode: true, devRegistry: false });
  try {
    await textOf(cache, () => "for everybody");
    const { entry } = cache.entryFor(new Request(url), url, false);
    await until(() => entry && cache.get(entry));
  } finally {
    cache.dispose();
  }
});
