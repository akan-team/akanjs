import path from "node:path";
import { openBrowser } from "../../test/browserView.fixture";
import { until } from "../../test/until";

interface Seen {
  rows: number;
  places: number[];
}

const built = await Bun.build({
  entrypoints: [path.join(import.meta.dir, "chat.page.fixture.tsx")],
  target: "browser",
  format: "esm",
  splitting: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
const files = new Map<string, Blob>();
for (const artifact of built.outputs) files.set(`/${path.basename(artifact.path)}`, artifact);
const entry = `/${path.basename(built.outputs.find((artifact) => artifact.kind === "entry-point")?.path ?? "")}`;
const publicEnv = {
  AKAN_PUBLIC_APP_NAME: "chat",
  AKAN_PUBLIC_REPO_NAME: "chat",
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
        `<!doctype html><html lang="en"><head><style>body{margin:0}.hidden{display:none}</style></head><body><script>globalThis.process=${JSON.stringify({ env: publicEnv })};addEventListener("error",(event)=>console.error(event.message))</script><script type="module" src="${entry}"></script></body></html>`,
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
const read = async <Value>(expression: string): Promise<Value> =>
  JSON.parse(await view.evaluate(`(async () => JSON.stringify(${expression}))()`)) as Value;
const isSo = (expression: string) => until(async () => await read<boolean>(expression), 30_000);
const scrollTo = (top: number) => view.evaluate(`void (document.getElementById("box").scrollTop = ${top})`);
const countNow = () => read<number>("messagesNow().length");
/** Reads up until `count` messages are there. */
const readUp = async (count: number) => {
  for (let held = await countNow(); held < count; held = await countNow()) {
    await scrollTo(100);
    await Bun.sleep(100);
    await scrollTo(0);
    await isSo(`messagesNow().length > ${held}`);
    await Bun.sleep(100);
  }
};

try {
  await view.navigate(`http://127.0.0.1:${server.port}/`);
  await isSo("globalThis.messagesNow?.().length > 0");
  await readUp(90);
  await view.evaluate("hear(40)");
  await isSo("messagesNow().length >= 130");
  //? In the padding below the last message: the browser itself would put whoever stands at the very end back there.
  const readBack = (await read<Seen>("goToEnd(10)")).rows;
  await isSo("messagesNow().length < 100");
  await Bun.sleep(300);
  const { places, rows } = await read<Seen>("framesSeen()");
  await readUp(160);
  const all = await read<string[]>("messagesNow()");
  const isInOrder = all.every((title, idx) => title === `m${String(idx + 1).padStart(4, "0")}`);
  const openSlow = async (more = "") => {
    await view.navigate(`http://127.0.0.1:${server.port}/?slow=300${more}`);
    await isSo("globalThis.messagesNow?.().length > 0");
    //? The load that begins as the page opens is over, and a whole window is to come.
    await isSo('messagesNow().length === 60 && !document.querySelector("svg")');
  };
  const readOn = async (going: string, more = "") => {
    await openSlow(more);
    return await read<object>(`await readOn(${going})`);
  };
  const meanwhile = {
    down: await readOn("{ by: 30 }"),
    downAnchored: await readOn("{ by: 30, heard: 3 }", "&anchors"),
    atEnd: await readOn("{ toEnd: 10, heard: 3 }"),
    atTop: await readOn("{ heard: 3 }"),
  };
  await openSlow();
  const home = await read<number>("await goHome()");
  await view.navigate(`http://127.0.0.1:${server.port}/?few`);
  await isSo("globalThis.messagesNow?.().length > 0");
  await isSo('messagesNow().length >= 9 && !document.querySelector("svg")');
  await Bun.sleep(300);
  const filled = await countNow();
  process.stdout.write(
    `${JSON.stringify({ readBack, rows, places, all: all.length, isInOrder, meanwhile, home, filled, errors })}\n`,
  );
} finally {
  view.close();
  await server.stop(true);
}
