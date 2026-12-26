import path from "node:path";
import { openBrowser } from "../test/browserView.fixture";

const built = await Bun.build({
  entrypoints: [path.join(import.meta.dir, "frozenWork.page.fixture.tsx")],
  target: "browser",
  format: "esm",
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
const page = (await built.outputs[0]?.text()) ?? "";
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/page.js") return new Response(page, { headers: { "content-type": "text/javascript" } });
    const body = pathname === "/" ? `<script type="module" src="/page.js"></script>` : "elsewhere";
    return new Response(`<!doctype html><html><body>${body}</body></html>`, {
      headers: { "content-type": "text/html" },
    });
  },
});

const view = openBrowser({ width: 400, height: 400 });
const shown = () => view.evaluate("document.querySelector('output')?.textContent ?? null");
const until = async (expression: string) => {
  for (let attempt = 0; attempt < 100 && !(await view.evaluate(expression)); attempt += 1) await Bun.sleep(50);
};

try {
  await view.navigate(`http://127.0.0.1:${server.port}/`);
  await until("!!document.querySelector('button')");
  await view.click("button");
  await until("document.querySelector('output').textContent === '0 1'");
  const before = await shown();
  await view.navigate(`http://127.0.0.1:${server.port}/elsewhere`);
  await view.evaluate("void setTimeout(() => history.back())");
  await until("!!document.querySelector('output')");
  await view.click("button");
  await Bun.sleep(500);
  process.stdout.write(
    JSON.stringify({ before, isRestored: await view.evaluate("globalThis.isRestored"), after: await shown() }),
  );
} finally {
  view.close();
  server.stop(true);
}
