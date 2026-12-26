import path from "node:path";
import { openBrowser } from "../../test/browserView.fixture";

//? A phone that needs longer than an early response used to be held to read and run the bundle.
const BUNDLE_MS = 12_000;
const bundled = async (file: string) => {
  const built = await Bun.build({
    entrypoints: [path.join(import.meta.dir, file)],
    target: "browser",
    format: "esm",
    define: { "process.env.AKAN_PUBLIC_LOCALES": JSON.stringify("en,ko") },
  });
  return (await built.outputs[0]?.text()) ?? "";
};
const app = await bundled("bootReads.page.fixture.ts");

const served: { path: string; ms: number }[] = [];
const aborted: string[] = [];
const openedAt = Date.now();
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/")
      return new Response(`<!doctype html><script type="module">${app}</script>`, {
        headers: { "content-type": "text/html" },
      });
    if (!pathname.startsWith("/api/")) return new Response("", { status: 404 });
    served.push({ path: pathname, ms: Date.now() - openedAt });
    request.signal.addEventListener("abort", () => aborted.push(pathname));
    await Bun.sleep(200);
    return Response.json({ path: pathname });
  },
});

const view = openBrowser({ width: 400, height: 400 });
try {
  await view.navigate(`http://127.0.0.1:${server.port}/#${BUNDLE_MS}`);
  for (let waited = 0; waited < BUNDLE_MS + 5_000; waited += 100) {
    if (await view.evaluate("!!globalThis.bootReadsAnswers")) break;
    await Bun.sleep(100);
  }
  const answers = await view.evaluate("globalThis.bootReadsAnswers");
  process.stdout.write(JSON.stringify({ answers, served: served.map((read) => read.path), aborted }));
} finally {
  view.close();
  await server.stop(true);
}
