import path from "node:path";
import { browserName, openBrowser } from "../test/browserView.fixture";

const built = await Bun.build({
  entrypoints: [path.join(import.meta.dir, "formKeys.page.fixture.tsx")],
  target: "browser",
  format: "esm",
  splitting: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
const files = new Map<string, Blob>();
for (const artifact of built.outputs) files.set(`/${path.basename(artifact.path)}`, artifact);
const entry = `/${path.basename(built.outputs.find((artifact) => artifact.kind === "entry-point")?.path ?? "")}`;
const publicEnv = {
  AKAN_PUBLIC_APP_NAME: "form",
  AKAN_PUBLIC_REPO_NAME: "form",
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
        `<!doctype html><html lang="en"><body><script>globalThis.process=${JSON.stringify({ env: publicEnv })};addEventListener("error",(event)=>console.error(event.message))</script><script type="module" src="${entry}"></script></body></html>`,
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
  height: 700,
  console: (type: string, ...args: unknown[]) => {
    if (type === "error") errors.push(args.map(String).join(" "));
  },
});

interface AxNode {
  role?: { value: string };
  name?: { value: string };
}
/** The role and the name the browser itself hands a screen reader for `expression`'s element. */
const heard = async (expression: string) => {
  //? WebDriver BiDi finds an element by its role and name and does not tell them, so the page reads them there.
  if (browserName === "firefox") return await view.evaluate<string>(`heard(${expression})`);
  const { result } = await view.cdp<{ result: { objectId: string } }>("Runtime.evaluate", { expression });
  const { nodes } = await view.cdp<{ nodes: AxNode[] }>("Accessibility.getPartialAXTree", {
    objectId: result.objectId,
    fetchRelatives: false,
  });
  return `${nodes[0]?.role?.value} ${nodes[0]?.name?.value}`;
};
const focused = () => heard("document.activeElement");
const chosen = () =>
  heard("document.getElementById(document.activeElement.getAttribute('aria-activedescendant')) ?? document.body");
const press = async (...keys: string[]) => {
  for (const key of keys) {
    await view.press(key);
    await view.evaluate("new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 20)))");
  }
};
const tabTo = async (name: string) => {
  for (let step = 0; step < 12; step += 1) {
    await press("Tab");
    if ((await focused()).endsWith(name)) return focused();
  }
  return `no ${name}, at ${await focused()}`;
};
const state = async () => JSON.parse(await view.evaluate("JSON.stringify(formState())"));
const shown = async (): Promise<string> => await view.evaluate("document.activeElement.value");
/** What the field at hand shows and what the form holds of it, after each key. */
const eachKey = async (field: "due" | "amount", keys: string[]) => {
  const seen: string[] = [];
  for (const key of keys) {
    await press(key);
    seen.push(`${await shown()} ${(await state())[field]}`);
  }
  return seen;
};
/** The browser's language decides which part of a date comes first. */
const toYear = async () => {
  for (let part = 0; part < 3; part += 1) {
    await press("ArrowUp");
    const isYear = (await shown()).startsWith("2027");
    await press("ArrowDown");
    if (isYear) return;
    await press("ArrowRight");
  }
};

try {
  await view.navigate(`http://127.0.0.1:${server.port}/`);
  for (let attempt = 0; attempt < 200 && !(await view.evaluate("!!document.querySelector('input')")); attempt += 1)
    await Bun.sleep(25);
  await press("Tab");
  const select = await focused();
  await press("Enter", "ArrowDown", "ArrowDown");
  const option = await chosen();
  await press("Enter");
  const picked = { ...(await state()), at: await focused() };
  await press("Tab");
  const clear = await focused();
  await press("Enter");
  const cleared = { ...(await state()), at: await focused() };
  await press("Tab");
  const chip = await focused();
  await press("Enter");
  const unchipped = { ...(await state()), at: await focused() };
  await view.type("man");
  await press("ArrowDown", "Enter", "Escape");
  const searched = { ...(await state()), at: await focused() };
  const day = await tabTo("Day");
  await press("ArrowUp");
  const from = await tabTo("From");
  await press("ArrowUp");
  const to = await tabTo("To");
  await press("ArrowUp");
  const dated = await state();
  await tabTo("Due");
  await toYear();
  const year = await eachKey("due", [..."2031"]);
  await tabTo("Amount");
  const number = await eachKey("amount", [..."-1,000", "Enter"]);
  await press(...Array.from({ length: 5 }, () => "Backspace"));
  const bound = await eachKey("amount", [..."9000", "Enter"]);
  process.stdout.write(
    JSON.stringify({
      select,
      option,
      picked,
      clear,
      cleared,
      chip,
      unchipped,
      searched,
      day,
      from,
      to,
      dated,
      year,
      number,
      bound,
      errors,
    }),
  );
} finally {
  view.close();
  server.stop(true);
}
