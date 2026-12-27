import path from "node:path";
import { renderToReadableStream } from "react-dom/server.edge";
import { createRequestStore, requestStorage } from "../fetch/requestStorage";
import { ScriptPolicy } from "../server/scriptPolicy";
import { SsrInlineScripts } from "../server/shared/ssrInlineScripts";
import { openBrowser } from "../test/browserView.fixture";
import { Code, NowDocument } from "./useNow.document.fixture";

const built = await Bun.build({
  entrypoints: [path.join(import.meta.dir, "useNow.page.fixture.tsx")],
  target: "browser",
  format: "esm",
  define: {
    "process.env": JSON.stringify({
      NODE_ENV: "production",
      AKAN_PUBLIC_APP_NAME: "now",
      AKAN_PUBLIC_REPO_NAME: "now",
      AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
      AKAN_PUBLIC_ENV: "testing",
    }),
  },
});
const client = await built.outputs[0]?.text();
const token = "t0";
//? As a page that a cache kept for a day.
const drawnAt = Date.now() - 86_400_000;
globalThis.nowOnServer = drawnAt;
const store = { ...createRequestStore(new Request("http://localhost/en")), drawnAt };
await Code.preload();
const draw = async () => await renderToReadableStream(<NowDocument />);
const withHead = SsrInlineScripts.injectIntoHead(await (requestStorage?.run(store, draw) ?? draw()), {
  bootstrap: { token, modules: ["/client.js"], drawnAt },
  modulePreloads: [],
});
const page = `${await new Response(withHead).text()}${SsrInlineScripts.startTags(token)}${SsrInlineScripts.endTags(token)}`;

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    if (new URL(request.url).pathname === "/client.js")
      return new Response(client, { headers: { "content-type": "text/javascript" } });
    const policy = ScriptPolicy.headersOf(
      { hashes: SsrInlineScripts.policyHashes() },
      { directives: null, own: true },
      { NODE_ENV: "production" },
    );
    return new Response(page, { headers: { "content-type": "text/html", ...policy } });
  },
});
const view = openBrowser({ width: 600, height: 400 });
const [hash = "", waitMs = "3400"] = process.argv.slice(2);
try {
  await view.navigate(`${server.url.href}${hash}`);
  await Bun.sleep(Number(waitMs));
  const seen = await view.evaluate("nowSeen()");
  const served = [...page.matchAll(/<(?:p|input) data-day="(\d+)"/g)].map(([, day]) => day);
  process.stdout.write(`${JSON.stringify({ served, ...(seen as object) })}\n`);
} finally {
  view.close();
  await server.stop(true);
}
