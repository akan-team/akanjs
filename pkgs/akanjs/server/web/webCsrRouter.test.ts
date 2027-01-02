import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_AKAN_I18N } from "akanjs/common";
import { HttpPeer } from "../../signal/httpPeer";
import { TestFolders } from "../../test/testFolders";
import { ROUTE_SEED_INDEX_JSON } from "../artifact";
import { getWebConfigFromEnv } from "../buildArtifact";
import { defaultAkanImageConfig } from "../imageConfig";
import { AppInfo } from "../ops/appInfo";
import { CsrOnlyPages } from "../proxy/csrOnlyPages";
import { CsrHeadWriter } from "./csrHead";
import { WebCsrRouter } from "./webCsrRouter";

const shell = (title: string) => `<!doctype html>
<html lang="en">
  <head>
    <title>${title}</title>
    <base href="/" />
    <script nonce="__AKAN_CSR_NONCE__" type="module" src="./_akan/csr/entry.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>`;

describe("WebCsrRouter", () => {
  let root = "";
  let origin = "";
  let server: Bun.Server<undefined> | null = null;
  const site = () => ({ artifactDir: path.join(root, ".akan", "artifact"), appDir: root, devBuild: false });
  const writeArtifact = async (web: { ssr: boolean; csr: boolean }) =>
    await Bun.write(
      path.join(root, ".akan", "artifact", "base-artifact.json"),
      JSON.stringify({
        rscClientUrl: "/_akan/rsc-client.js",
        vendorMap: {},
        pagesBundlePath: "server/pages.js",
        pagesBundleBuildId: 1,
        cssAssets: {},
        domains: [],
        subRoutes: {},
        basePaths: ["admin"],
        branches: [],
        i18n: DEFAULT_AKAN_I18N,
        imageConfig: defaultAkanImageConfig,
        web,
      }),
    );
  const get = async (route: string, headers: Record<string, string> = {}) =>
    await fetch(`${origin}${route}`, { headers, redirect: "manual" });

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "akan-csr-only-"));
    const artifactDir = path.join(root, ".akan", "artifact");
    await mkdir(path.join(artifactDir, "csr", "_akan", "csr"), { recursive: true });
    await mkdir(path.join(root, "public"), { recursive: true });
    await writeArtifact({ ssr: true, csr: true });
    await Bun.write(
      path.join(artifactDir, ROUTE_SEED_INDEX_JSON),
      JSON.stringify({
        entries: ["/:lang", "/:lang/user/:id"].map((pattern) => ({ routeId: pattern, pattern, seeds: [] })),
        globalLayoutFiles: [],
      }),
    );
    await Bun.write(path.join(artifactDir, "csr", "index.html"), shell("root"));
    await Bun.write(path.join(artifactDir, "csr", "admin.html"), shell("admin"));
    await Bun.write(path.join(artifactDir, "csr", "_akan", "csr", "entry.js"), "export const entry = 1;");
    await Bun.write(path.join(root, "public", "logo.txt"), "logo");
    const router = await WebCsrRouter.create(site());
    if (!router) throw new Error("no router");
    server = Bun.serve({ port: 0, routes: router.routes() } as Parameters<
      typeof Bun.serve
    >[0]) as Bun.Server<undefined>;
    origin = `http://localhost:${server.port}`;
  });

  afterAll(async () => {
    await server?.stop(true);
    await TestFolders.remove(root);
  });

  test("answers every page path with the built document, under a nonce of the response", async () => {
    for (const route of ["/en/home", "/en/tickets/12", "/en/user/jane.doe?tab=1"]) {
      const res = await get(route, { "sec-fetch-dest": "document" });
      const html = await res.text();
      expect([route, res.status, res.headers.get("content-type")]).toEqual([route, 200, "text/html; charset=utf-8"]);
      expect(html).toContain("<title>root</title>");
      expect(html).not.toContain("__AKAN_CSR_NONCE__");
      const nonce = /nonce="([^"]+)"/.exec(html)?.[1];
      expect(res.headers.get("content-security-policy")).toContain(`'nonce-${nonce}'`);
    }
    expect(await (await get("/en/admin/users")).text()).toContain("<title>admin</title>");
    expect(await (await get("/__csr")).text()).toContain("<title>root</title>");
  });

  test("names the build's time in the document as it goes out, and leaves the built file alone", async () => {
    expect(await (await get("/en/home")).text()).toContain(`<base href="/" />`);
    const builtAt = spyOn(AppInfo, "builtAt").mockReturnValue(1_798_776_686_315);
    const html = await (await get("/en/home")).text();
    const script = { "sec-fetch-dest": "empty" };
    const toScript = await (await get("/en/home?csr=true", script)).text();
    builtAt.mockRestore();
    expect(html).toContain(`<base data-akan-built-at="1798776686315" href="/" />`);
    expect(toScript).toContain(`data-akan-built-at="1798776686315"`);
    expect((await get("/en/home", script)).status).toBe(404);
  });

  test("under a path a trusted hop forwarded, the document loads its files and reads its mount from that path", async () => {
    const sheet =
      '<style>@font-face{src:url(/_akan/fonts/a.woff2)}.b{background:url("/bg.png")}.c{background:url(//cdn/x.png)}</style>';
    const artifactCsr = path.join(root, ".akan", "artifact", "csr", "index.html");
    await Bun.write(
      artifactCsr,
      shell("root").replace(
        "</head>",
        `${sheet}<script>const at = "url(/kept)"; const css = "<style>.d{background:url(/own.png)}</style>";</script><SCRIPT>const up = "<style>url(/up)</style>";</SCRIPT ></head>`,
      ),
    );
    try {
      const claimed = await (await get("/en/home", { "x-forwarded-prefix": "/apps/ticket" })).text();
      expect(claimed).toContain('<base href="/" />');
      HttpPeer.resolver = () => null;
      const mounted = await (await get("/en/home", { "x-forwarded-prefix": "/apps/ticket" })).text();
      expect(mounted).toContain('<base href="/apps/ticket/" data-akan-mount="/apps/ticket" />');
      expect(mounted).toContain("url(/apps/ticket/_akan/fonts/a.woff2)");
      expect(mounted).toContain('url("/apps/ticket/bg.png")');
      expect(mounted).toContain("url(//cdn/x.png)");
      expect(mounted).toContain('const at = "url(/kept)";');
      expect(mounted).toContain('const css = "<style>.d{background:url(/own.png)}</style>";');
      expect(mounted).toContain('const up = "<style>url(/up)</style>";');
      expect(await (await get("/en/home", { "x-forwarded-prefix": '/a"><script>' })).text()).toContain(
        '<base href="/" />',
      );
      expect(await (await get("/en/home")).text()).toContain('<base href="/" />');
    } finally {
      HttpPeer.resolver = null;
      await Bun.write(artifactCsr, shell("root"));
    }
  });

  test("writes the head the app's hook names into the document, and answers with the hook's own response", async () => {
    const asked: string[] = [];
    CsrHeadWriter.use(async (req) => {
      const url = new URL(req.url);
      asked.push(url.pathname);
      if (url.pathname === "/en/gone") return new Response("taken down", { status: 404 });
      if (url.pathname === "/en/broken") throw new Error("lookup failed");
      if (url.pathname === "/en/plain") return null;
      return {
        title: 'Quote <42> & "more"',
        meta: { description: 'A "quoted" <b>offer</b>', robots: "noindex", "og:title": "Quote 42", unset: undefined },
        canonical: "https://docs.example/q/42?a=1&b=2",
      };
    });
    try {
      const shared = await get("/en/q/42");
      const html = await shared.text();
      expect(shared.status).toBe(200);
      expect(html).toContain("<title>Quote &lt;42&gt; &amp; &quot;more&quot;</title>");
      expect(html).not.toContain("<title>root</title>");
      expect(html).toContain('<meta name="description" content="A &quot;quoted&quot; &lt;b&gt;offer&lt;/b&gt;" />');
      expect(html).toContain('<meta name="robots" content="noindex" />');
      expect(html).toContain('<meta property="og:title" content="Quote 42" />');
      expect(html).toContain('<link rel="canonical" href="https://docs.example/q/42?a=1&amp;b=2" />');
      expect(html).not.toContain("unset");
      expect(html.indexOf("og:title")).toBeLessThan(html.indexOf("<script"));

      const gone = await get("/en/gone");
      expect([gone.status, await gone.text()]).toEqual([404, "taken down"]);
      for (const route of ["/en/plain", "/en/broken"])
        expect(await (await get(route)).text()).toContain("<title>root</title>");
      expect((await get("/_akan/csr/entry.js")).status).toBe(200);
      expect(asked).toEqual(["/en/q/42", "/en/gone", "/en/plain", "/en/broken"]);
    } finally {
      CsrHeadWriter.use(null);
    }
  });

  test("serves the bundle's files and the public folder, and 404 for a file that is not there", async () => {
    const entry = await get("/_akan/csr/entry.js");
    expect([entry.status, await entry.text()]).toEqual([200, "export const entry = 1;"]);
    expect(entry.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await (await get("/logo.txt")).text()).toBe("logo");
    expect((await get("/_akan/csr/gone.js")).status).toBe(404);
    expect((await get("/missing.png", { "sec-fetch-dest": "image" })).status).toBe(404);
    expect((await get("/en/tickets", { "sec-fetch-dest": "empty" })).status).toBe(404);
    expect((await get("/en/report.pdf", { "sec-fetch-dest": "document" })).status).toBe(200);
    expect((await get("/en/report.pdf")).status).toBe(404);
    expect((await fetch(`${origin}/en/tickets`, { method: "POST" })).status).toBe(404);
  });

  test("answers a route with a dot in it to a caller that does not say what it asks for", async () => {
    const page = await get("/en/user/jane.doe");
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<title>root</title>");
    expect((await get("/en/user/jane.doe", { "sec-fetch-dest": "script" })).status).toBe(404);
    for (const probe of ["/missing.js", "/.env", "/wp-login.php", "/en/user/a/b.png"])
      expect([probe, (await get(probe)).status]).toEqual([probe, 404]);
  });

  test("answers an address whose escapes are no text as any other no route matches", async () => {
    for (const address of ["/en/user/%E0%A4%A", "/en/user/%", "/%E0%A4%A"])
      expect([address, (await get(address, { "sec-fetch-dest": "document" })).status]).toEqual([address, 200]);
    expect((await get("/en/user/%E0%A4%A.png")).status).toBe(404);
    expect((await get("/_akan/csr/%E0%A4%A.js")).status).toBe(404);
  });

  test("tells the locale proxy that every page here is a CSR page", async () => {
    CsrOnlyPages.on = false;
    expect(await WebCsrRouter.create({ ...site(), devBuild: true })).toBeNull();
    expect(CsrOnlyPages.on).toBe(false);
    expect(await WebCsrRouter.create(site())).not.toBeNull();
    expect(CsrOnlyPages.on).toBe(true);
  });

  test("answers ?csr=true as any other page, with the head the app names", async () => {
    CsrHeadWriter.use((req) =>
      new URL(req.url).pathname === "/en/gone" ? new Response("gone", { status: 410 }) : { title: "Named" },
    );
    try {
      expect(await (await get("/en/home?csr=true")).text()).toContain("<title>Named</title>");
      expect((await get("/en/gone?csr=true")).status).toBe(410);
    } finally {
      CsrHeadWriter.use(null);
    }
  });

  test("never serves a built document as a file", async () => {
    for (const route of ["/index.html", "/admin.html", "/INDEX.HTML", "/Index.Html"]) {
      const res = await get(route);
      expect([route, res.headers.get("cache-control")?.includes("immutable") ?? false]).toEqual([route, false]);
      if (res.status === 200) expect(await res.text()).not.toContain("__AKAN_CSR_NONCE__");
    }
  });

  test("is not made for a dev build, a build without CSR, or one with no CSR folder", async () => {
    expect(await WebCsrRouter.create({ ...site(), devBuild: true })).toBeNull();
    expect(await WebCsrRouter.create({ ...site(), artifactDir: path.join(root, "none") })).toBeNull();
    await writeArtifact({ ssr: true, csr: false });
    expect(await WebCsrRouter.create(site())).toBeNull();
    await writeArtifact({ ssr: true, csr: true });
  });
});

describe("getWebConfigFromEnv", () => {
  const withEnv = (env: Record<string, string | undefined>) => {
    const kept = { AKAN_SSR: process.env.AKAN_SSR, AKAN_CSR: process.env.AKAN_CSR };
    for (const [name, value] of Object.entries({ AKAN_SSR: undefined, AKAN_CSR: undefined, ...env }))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    try {
      return getWebConfigFromEnv();
    } finally {
      for (const [name, value] of Object.entries(kept))
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
    }
  };

  test("keeps CSR without SSR only when AKAN_CSR asks for it", () => {
    expect(withEnv({})).toEqual({ ssr: true, csr: true });
    expect(withEnv({ AKAN_CSR: "false" })).toEqual({ ssr: true, csr: false });
    expect(withEnv({ AKAN_SSR: "false" })).toEqual({ ssr: false, csr: false });
    expect(withEnv({ AKAN_SSR: "0", AKAN_CSR: "0" })).toEqual({ ssr: false, csr: false });
    expect(withEnv({ AKAN_SSR: "false", AKAN_CSR: "true" })).toEqual({ ssr: false, csr: true });
    expect(withEnv({ AKAN_SSR: "0", AKAN_CSR: "1" })).toEqual({ ssr: false, csr: true });
  });
});
