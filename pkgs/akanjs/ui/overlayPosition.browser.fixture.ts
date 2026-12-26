import path from "node:path";
import { openBrowser } from "../test/browserView.fixture";

const built = await Bun.build({
  entrypoints: [path.join(import.meta.dir, "overlayPosition.page.fixture.tsx")],
  target: "browser",
  format: "esm",
  splitting: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
const files = new Map<string, Blob>();
for (const artifact of built.outputs) files.set(`/${path.basename(artifact.path)}`, artifact);
const entry = `/${path.basename(built.outputs.find((artifact) => artifact.kind === "entry-point")?.path ?? "")}`;
const publicEnv = {
  AKAN_PUBLIC_APP_NAME: "overlay",
  AKAN_PUBLIC_REPO_NAME: "overlay",
  AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
  AKAN_PUBLIC_ENV: "testing",
  AKAN_PUBLIC_OPERATION_MODE: "cloud",
};
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/")
      return new Response(
        `<!doctype html><html><head><style>ul{margin:0}</style></head><body><script>globalThis.process=${JSON.stringify({ env: publicEnv })}</script><script type="module" src="${entry}"></script></body></html>`,
        { headers: { "content-type": "text/html" } },
      );
    const file = files.get(pathname);
    return file
      ? new Response(file, { headers: { "content-type": "text/javascript" } })
      : new Response("", { status: 404 });
  },
});

const errors: string[] = [];
const view = openBrowser({
  width: 600,
  height: 500,
  console: (type: string, ...args: unknown[]) => {
    if (type === "error") errors.push(args.map(String).join(" "));
  },
});
const frames =
  "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60))))";
const place = async () => {
  await view.evaluate(frames);
  return JSON.parse(
    await view.evaluate(`(() => {
      const trigger = document.getElementById("trigger").getBoundingClientRect();
      const menu = document.querySelector("ul").getBoundingClientRect();
      return JSON.stringify({ below: menu.top - trigger.bottom, above: trigger.top - menu.bottom, left: menu.left - Math.max(trigger.left, 8), height: menu.height });
    })()`),
  );
};
const scene = (next: object) => view.evaluate(`setScene(${JSON.stringify(next)})`);

try {
  await view.navigate(`http://127.0.0.1:${server.port}/`);
  for (let attempt = 0; attempt < 200 && !(await view.evaluate("!!document.getElementById('trigger')")); attempt += 1)
    await Bun.sleep(25);
  await view.evaluate("document.getElementById('trigger').click()");
  const opened = await place();
  await scene({ items: 4 });
  const grown = await place();
  await scene({ rowsAbove: 3 });
  const pushedDown = await place();
  await scene({ indent: 120 });
  const pushedAside = await place();
  await scene({ label: "M" });
  await scene({ indent: 130 });
  const shrunkThenMoved = await place();
  await scene({ rowsAbove: 10 });
  const nearBottom = await place();
  process.stdout.write(JSON.stringify({ opened, grown, pushedDown, pushedAside, shrunkThenMoved, nearBottom, errors }));
} finally {
  view.close();
  server.stop(true);
}
