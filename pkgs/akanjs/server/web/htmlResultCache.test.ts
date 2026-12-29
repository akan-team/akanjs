import { describe, expect, test } from "bun:test";
import { Logger } from "akanjs/common";
import { createRequestStore } from "akanjs/fetch";
import { until } from "../../test/until";
import type { RouteCacheRenderState } from "../shared/cachePolicy";
import { type HtmlCacheEntry, HtmlResultCache } from "./htmlResultCache";

const site = { locales: ["en", "ko"], basePaths: ["shop"] };

const open = () => {
  const cache = new HtmlResultCache({ prodMode: true, devRegistry: false, site: () => site });
  const lookUp = (href: string) => {
    const req = new Request(`https://example.test${href}`);
    const { entry, reason } = cache.entryFor(req, new URL(req.url), false);
    return { req, entry, reason, kept: entry ? cache.get(entry) !== null : false };
  };
  /** Begins a render of the page; the answer ends it. */
  const draw = (href: string, state: RouteCacheRenderState = { cacheable: true }) => {
    const { req, entry } = lookUp(href);
    const page = new TransformStream<Uint8Array, Uint8Array>();
    const stored = cache.storeWhileStreaming(page.readable, {
      entry: entry as HtmlCacheEntry,
      pathname: new URL(req.url).pathname,
      lateControl: Promise.resolve(null),
      cacheState: Promise.resolve(state),
      hostRequestStore: createRequestStore(req),
      logger: new Logger("HtmlResultCacheTest"),
    });
    const read = new Response(stored).text();
    return async () => {
      const writer = page.writable.getWriter();
      void writer.write(new TextEncoder().encode(`<p>${href}</p>`));
      void writer.close();
      await read;
    };
  };
  const isKept = async (href: string) => await until(() => lookUp(href).kept, 10_000, 1);
  const keep = async (href: string, state?: RouteCacheRenderState) => {
    await draw(href, state)();
    await isKept(href);
  };
  return { cache, lookUp, draw, isKept, keep, kept: (...hrefs: string[]) => hrefs.filter((href) => lookUp(href).kept) };
};

describe("HtmlResultCache drops", () => {
  test("a page whose render began before a drop is not stored after it, and another page's render is", async () => {
    const { cache, draw, isKept, keep, kept } = open();
    const [post, about] = [draw("/en/blog/a", { cacheable: true, tags: ["blog"] }), draw("/en/about")];
    cache.invalidate({ tags: ["blog"] });
    await post();
    await about();
    await isKept("/en/about");
    expect(kept("/en/blog/a", "/en/about")).toEqual(["/en/about"]);

    await keep("/en/blog/a", { cacheable: true, tags: ["blog"] });
    expect(kept("/en/blog/a")).toEqual(["/en/blog/a"]);
    cache.dispose();
  });

  test("a path takes every language, base path and query, and everything under it", async () => {
    const pages = ["/en/blog/a", "/ko/blog", "/en/shop/blog/a", "/en/blog/a?page=2", "/en/blogger", "/ko"];
    const { cache, keep, kept } = open();
    const fill = async () => await Promise.all(pages.map((href) => keep(href)));
    await fill();
    expect(kept(...pages)).toEqual(pages);
    cache.invalidate({ paths: ["/blog"] });
    expect(kept(...pages)).toEqual(["/en/blogger", "/ko"]);
    await fill();
    cache.invalidate({ paths: ["/"] });
    expect(kept(...pages)).toEqual([]);
    cache.dispose();
  });

  test("keeps a page for its own ttl in place of the server's, and never past what a replay had left", async () => {
    const { cache, keep, kept } = open();
    await keep("/en/long", { cacheable: true, ttlSeconds: 3600 });
    await keep("/en/short", { cacheable: true, ttlSeconds: 0.05 });
    await keep("/en/left", { cacheable: true, ttlSeconds: 3600, revalidate: 0.05 });
    await Bun.sleep(80);
    expect(kept("/en/long", "/en/short", "/en/left")).toEqual(["/en/long"]);
    cache.dispose();
  });
});
