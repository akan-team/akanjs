import path from "node:path";
import { openBrowser } from "../test/browserView.fixture";

const built = await Bun.build({
  entrypoints: [path.join(import.meta.dir, "touch.page.fixture.tsx")],
  target: "browser",
  format: "esm",
  splitting: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
const files = new Map<string, Blob>();
for (const artifact of built.outputs) files.set(`/${path.basename(artifact.path)}`, artifact);
const entry = `/${path.basename(built.outputs.find((artifact) => artifact.kind === "entry-point")?.path ?? "")}`;
const publicEnv = {
  AKAN_PUBLIC_APP_NAME: "touch",
  AKAN_PUBLIC_REPO_NAME: "touch",
  AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
  AKAN_PUBLIC_ENV: "testing",
  AKAN_PUBLIC_OPERATION_MODE: "cloud",
};
//* What Tailwind compiles these classes to, for the ones a gesture depends on.
const css = `body{margin:0}.flex{display:flex}.fixed{position:fixed}.bottom-0{bottom:0}.left-0{left:0}.w-full{width:100%}
.h-full{height:100%}.overflow-hidden{overflow:hidden}.bg-card{height:90dvh}.py-3{padding-block:12px}.h-1{height:4px}
.w-10{width:40px}.justify-center{justify-content:center}.touch-none{touch-action:none}.touch-pan-y{touch-action:pan-y}`;
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/")
      return new Response(
        `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><style>${css}</style></head><body><script>globalThis.process=${JSON.stringify({ env: publicEnv })};addEventListener("error",(event)=>console.error(event.message))</script><script type="module" src="${entry}"></script></body></html>`,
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
  width: 390,
  height: 700,
  console: (type: string, ...args: unknown[]) => {
    if (type === "error") errors.push(args.map(String).join(" "));
  },
});
const read = async (expression: string) => JSON.parse(await view.evaluate(`JSON.stringify(${expression})`));
const centerOf = (selector: string, index = 0): Promise<{ x: number; y: number }> =>
  read(`(() => {
    const box = document.querySelectorAll(${JSON.stringify(selector)})[${index}].getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  })()`);
const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: { x: number; y: number }) =>
  view.cdp("Input.dispatchTouchEvent", { type, touchPoints: at ? [at] : [] });
const steps = 12;
const drag = async (from: { x: number; y: number }, dx: number, dy: number, halfway?: string) => {
  await touch("touchStart", from);
  for (let step = 1; step <= steps; step += 1) {
    await touch("touchMove", { x: from.x + (dx * step) / steps, y: from.y + (dy * step) / steps });
    await Bun.sleep(20);
    if (halfway && step === steps / 2) await view.evaluate(halfway);
  }
  await touch("touchEnd");
  await Bun.sleep(900);
};
const screensAt = () =>
  read(`["home", "chat", "me"].map((id) => Math.round(document.getElementById(id).getBoundingClientRect().left))`);
const size = (width: number, height: number) =>
  view.cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });

try {
  // A view has no session to send to before its first page.
  await view.navigate("about:blank");
  await view.cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  await size(390, 700);
  await view.navigate(`http://127.0.0.1:${server.port}/`);
  for (let attempt = 0; attempt < 200 && !(await view.evaluate("!!document.getElementById('open')")); attempt += 1)
    await Bun.sleep(25);

  const handle = "[data-akan-drag-handle]";
  await drag(await centerOf(handle, 0), 0, 70);
  const draggedDown = (await read("touchState()")).rows;
  await drag(await centerOf(handle, 3), 0, -70);
  const draggedUp = (await read("touchState()")).rows;
  await view.evaluate(`changeRows(() => ["one", "two", "three", "four"])`);
  await drag(await centerOf(handle, 0), 0, 70, `changeRows((rows) => [...rows, "five"])`);
  const draggedWhileOneCame = (await read("touchState()")).rows;
  await view.evaluate(`changeRows(() => ["one", "two", "three", "four"])`);
  await drag(await centerOf(handle, 0), 0, 70, `changeRows((rows) => rows.slice(1))`);
  const draggedWhileItWent = (await read("touchState()")).rows;
  const scrolled = await read("scrollY");

  await view.evaluate("document.getElementById('open').click()");
  await Bun.sleep(900);
  const sheetOpened = (await read("touchState()")).isSheetOpen;
  await drag(await centerOf(".cursor-grab.py-3"), 0, 400);
  const sheetDragged = (await read("touchState()")).isSheetOpen;

  await view.evaluate("document.querySelector('#home > div').click()");
  await Bun.sleep(900);
  const chosen = await screensAt();
  await drag({ x: 300, y: 100 }, -250, 0);
  const swiped = await screensAt();
  await size(700, 390);
  await Bun.sleep(300);
  const turned = await screensAt();

  await view.evaluate("document.activeElement?.blur()");
  const stops: string[] = [];
  const isUnmoved = "document.activeElement === (globalThis.lastStop ?? document.body)";
  for (let step = 0; step < 2; step += 1) {
    //? Chrome on Linux may swallow the first key after a blur, so one that moved nothing is pressed again.
    for (let press = 0; press < 3 && (press === 0 || (await read(isUnmoved))); press += 1) {
      await view.press("Tab");
      for (let wait = 0; wait < 20 && (await read(isUnmoved)); wait += 1) await Bun.sleep(25);
    }
    await view.evaluate("void (globalThis.lastStop = document.activeElement)");
    stops.push(await read("document.activeElement?.textContent ?? ''"));
  }
  const afterTab = await screensAt();
  process.stdout.write(
    JSON.stringify({
      draggedDown,
      draggedUp,
      draggedWhileOneCame,
      draggedWhileItWent,
      scrolled,
      sheetOpened,
      sheetDragged,
      chosen,
      swiped,
      turned,
      stops,
      afterTab,
      errors,
    }),
  );
} finally {
  view.close();
  server.stop(true);
}
