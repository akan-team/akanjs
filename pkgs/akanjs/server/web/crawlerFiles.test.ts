import { describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Logger } from "akanjs/common";
import { TestFolders } from "../../test/testFolders";
import { CrawlerFiles } from "./crawlerFiles";
import type { RscWorker } from "./rscWorkerHost";
import { routeContextOf } from "./webRouteContext.fixture";

const workerOf = (publicRoutes: () => Promise<string[]>) => ({ publicRoutes }) as unknown as RscWorker;

const ask = async (files: CrawlerFiles, pathname: string, host = "example.com") => {
  const url = new URL(pathname, `http://${host}`);
  const answer = await files.answer(new Request(url, { headers: { host } }), url);
  return answer && { status: answer.status, headers: answer.headers, body: await answer.text() };
};

const locs = (xml = "") => [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map(([, loc]) => loc);

describe("CrawlerFiles", () => {
  test("lists in the sitemap the routes the pages call public, and asks them once for as long as the answer holds", async () => {
    let asked = 0;
    const rsc = workerOf(async () => {
      asked += 1;
      return ["/:lang/about"];
    });
    const files = new CrawlerFiles(routeContextOf(["/:lang/about", "/:lang/home"]), { rsc, publicDir: "/none" });
    const sitemap = await ask(files, "/sitemap.xml");
    expect(locs(sitemap?.body)).toEqual(["http://example.com/en/about", "http://example.com/ko/about"]);
    expect(sitemap?.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(locs((await ask(files, "/sitemap.xml", "other.example.com"))?.body)[0]).toBe(
      "http://other.example.com/en/about",
    );
    expect(asked).toBe(1);
  });

  test("answers 503, kept by nobody, while the pages cannot be asked, and asks again", async () => {
    const warned = spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    try {
      const answers = [() => Promise.reject(new Error("worker stopped")), () => Promise.resolve(["/:lang/about"])];
      const rsc = workerOf(() => answers.shift()?.() ?? Promise.reject(new Error("asked too often")));
      const files = new CrawlerFiles(routeContextOf(["/:lang/about"]), { rsc, publicDir: "/none" });
      const refused = await ask(files, "/sitemap.xml");
      expect([refused?.status, refused?.headers.get("cache-control")]).toEqual([503, "no-store"]);
      expect((await ask(files, "/sitemap.xml"))?.status).toBe(200);
    } finally {
      warned.mockRestore();
    }
  });

  test("points robots.txt at the sitemap of the host asked, and at none where there is none", async () => {
    const rsc = workerOf(async () => []);
    const context = routeContextOf(["/:lang/shop"], { shop: ["shop.example.com"] });
    const files = new CrawlerFiles(context, { rsc, publicDir: "/none" });
    expect((await ask(files, "/robots.txt", "shop.example.com"))?.body).toContain(
      "\nSitemap: http://shop.example.com/sitemap.xml\n",
    );
    expect((await ask(files, "/robots.txt"))?.body).not.toContain("Sitemap:");
    expect(await ask(files, "/sitemap.xml")).toBeNull();

    const publicDir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-crawler-files-"));
    try {
      fs.writeFileSync(path.join(publicDir, "sitemap.xml"), "<urlset/>");
      const own = new CrawlerFiles(context, { rsc, publicDir });
      expect((await ask(own, "/robots.txt"))?.body).toContain("\nSitemap: http://example.com/sitemap.xml\n");
    } finally {
      TestFolders.removeNow(publicDir);
    }
  });
});
