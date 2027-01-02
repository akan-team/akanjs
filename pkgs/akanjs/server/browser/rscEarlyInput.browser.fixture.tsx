import path from "node:path";
import { renderToReadableStream } from "react-dom/server.edge";
import { browserName, openBrowser } from "../../test/browserView.fixture";
import { ScriptPolicy } from "../scriptPolicy";
import { SsrInlineScripts } from "../shared/ssrInlineScripts";
import { EarlyInputDocument } from "./rscEarlyInput.document.fixture";

const built = await Bun.build({
  entrypoints: [path.join(import.meta.dir, "rscEarlyInput.page.fixture.tsx")],
  target: "browser",
  format: "esm",
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
const client = await built.outputs[0]?.text();

const token = "t0";
const holds = new Map<string, PromiseWithResolvers<void>>();
const hold = (pathname: string) => holds.set(pathname, Promise.withResolvers<void>());
const release = (pathname: string) => holds.get(pathname)?.resolve();

const documentOf = async () => {
  const html = await renderToReadableStream(<EarlyInputDocument />);
  await html.allReady;
  const withHead = SsrInlineScripts.injectIntoHead(html, {
    bootstrap: { token, modules: ["/client.js"] },
    modulePreloads: [],
  });
  return `${await new Response(withHead).text()}${SsrInlineScripts.startTags(token)}${SsrInlineScripts.endTags(token)}`;
};

const documents: string[] = [];
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const { pathname, search } = new URL(request.url);
    if (pathname === "/") {
      documents.push(search);
      const policy = ScriptPolicy.headersOf(
        { hashes: SsrInlineScripts.policyHashes() },
        { directives: null, own: true },
        { NODE_ENV: "production" },
      );
      return new Response(await documentOf(), { headers: { "content-type": "text/html", ...policy } });
    }
    if (pathname === "/elsewhere") return new Response("elsewhere", { headers: { "content-type": "text/html" } });
    await holds.get(pathname)?.promise;
    if (pathname === "/client.js") return new Response(client, { headers: { "content-type": "text/javascript" } });
    return new Response("");
  },
});

const errors: string[] = [];
const view = openBrowser({
  width: 600,
  height: 600,
  console: (type: string, ...args: unknown[]) => {
    if (type === "error") errors.push(args.map(String).join(" "));
  },
});
const until = async (expression: string) => {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (await view.evaluate(expression)) return;
    await Bun.sleep(20);
  }
  errors.push(`timed out waiting for ${expression}`);
};
const press = async (id: string) => {
  const { x, y } = (await view.evaluate(
    `(() => { const box = document.getElementById("${id}").getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; })()`,
  )) as { x: number; y: number };
  await view.click(x, y);
};
const type = (text: string) => view.type(text);
const pickLarge = () =>
  view.evaluate(
    "(() => { const size = document.getElementById('size'); size.value = 'large'; for (const type of ['input', 'change']) size.dispatchEvent(new Event(type, { bubbles: true })); })()",
  );
const open = async () => {
  hold("/client.js");
  hold("/late-chunk");
  documents.length = 0;
  await view.navigate("about:blank");
  //? Not `navigate`, which waits for the load event the held client module keeps back.
  await view.evaluate(`void setTimeout(() => location.assign("http://127.0.0.1:${server.port}/"), 50)`);
  await until("!!document.getElementById('late')");
};
const goLive = async () => {
  release("/client.js");
  await until("document.documentElement.dataset.live === '1'");
  await Bun.sleep(150);
};
const result = async () => ({
  log: await view.evaluate("(globalThis.earlyInputLog ?? []).slice()"),
  state: await view.evaluate("document.getElementById('state').textContent"),
  text: await view.evaluate("document.getElementById('text').value"),
  documents: documents.length,
});

try {
  await open();
  await press("icon");
  await press("other");
  await press("icon");
  await press("link");
  const before = await result();
  await goLive();
  const presses = await result();
  await press("press");
  const pressedLive = await result();

  await open();
  await press("text");
  await type("hello");
  await press("agreed");
  await pickLarge();
  await goLive();
  const fields = await result();

  await open();
  await press("turn");
  await press("keep");
  await goLive();
  const chosen = await result();

  await open();
  await press("text");
  await type("sent");
  await press("send");
  await Bun.sleep(100);
  await goLive();
  const submitted = await result();

  await open();
  await goLive();
  await press("words");
  for (const letter of "typed live") await type(letter);
  const typedLive = await view.evaluate("document.getElementById('words').value");

  await open();
  await goLive();
  await press("late");
  await press("late");
  await Bun.sleep(250);
  const beforeChunk = await result();
  release("/late-chunk");
  await until("(globalThis.earlyInputLog ?? []).length > 0");
  await Bun.sleep(250);
  const afterChunk = await result();

  const lateField = async (id = "lateText", state = "lateState") => ({
    value: await view.evaluate(`document.getElementById("${id}").value`),
    state: await view.evaluate(`document.getElementById("${state}").textContent`),
  });
  await open();
  await press("lateText");
  await type("typed");
  await goLive();
  await type(" early");
  release("/late-chunk");
  await until("document.documentElement.dataset.late === '1'");
  for (const letter of " and on") await view.press(letter);
  await Bun.sleep(300);
  const typedOn = await lateField();

  await open();
  await press("lateText");
  await type("typed");
  await goLive();
  await type(" early");
  release("/late-chunk");
  await until("document.documentElement.dataset.late === '1'");
  await Bun.sleep(300);
  const typedLate = await lateField();

  await open();
  await goLive();
  await view.evaluate(`(() => {
    const field = document.getElementById("lateText");
    field.value = "filled in";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    window.told = 0;
    addEventListener("input", () => (window.told += 1), true);
  })()`);
  release("/late-chunk");
  await until("document.documentElement.dataset.late === '1'");
  await Bun.sleep(300);
  const filledLate = { ...(await lateField()), told: await view.evaluate("window.told") };

  const compose = async (text: string, committed = "") => {
    const key = { key: "Process", windowsVirtualKeyCode: 229 };
    await view.cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key });
    if (committed) await view.cdp("Input.insertText", { text: committed });
    await view.cdp("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    await view.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...key });
  };
  const composedIn = async (id: string) => {
    await open();
    await goLive();
    await press(id);
    await compose("ㅎ");
    release("/late-chunk");
    await until("document.documentElement.dataset.late === '1'");
    await Bun.sleep(30);
    for (const text of ["하", "한"]) await compose(text);
    await compose("ㄱ", "한");
    for (const text of ["그", "글"]) await compose(text);
    await view.cdp("Input.insertText", { text: "글" });
    await Bun.sleep(300);
    return await lateField(id, `${id === "lateText" ? "late" : id}State`);
  };
  //? No other browser lets a test play the input method.
  const composed: Awaited<ReturnType<typeof composedIn>>[] = [];
  if (browserName === "chrome")
    for (const id of ["lateText", "lateNote", "lateName", "lateAbout"]) composed.push(await composedIn(id));

  await open();
  await goLive();
  await press("green");
  for (const id of ["lateAbout", "lateName"]) {
    await press(id);
    await type("typed");
  }
  release("/late-chunk");
  await until("document.documentElement.dataset.late === '1'");
  await press("lateOn");
  await Bun.sleep(300);
  const leftAndTicked = {
    name: await lateField("lateName", "lateNameState"),
    about: await lateField("lateAbout", "lateAboutState"),
    picked: await view.evaluate("document.getElementById('lateFormState').textContent"),
    log: (await result()).log,
  };

  await open();
  await goLive();
  await press("lateDraft");
  await type("new");
  release("/late-chunk");
  await until("document.documentElement.dataset.late === '1'");
  await Bun.sleep(300);
  const draft = await lateField("lateDraft", "lateDraftState");

  //? A form is drawn a part at a time here, and another part comes alive between two of them.
  const wakeAsideMidway = `globalThis.earlyInputDrags = true;
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      const isDrawn = Object.keys(document.getElementById("deedForm")).some((key) => key.startsWith("__reactProps"));
      if (isDrawn) document.getElementById("aside").click();
      else port2.postMessage(0);
    };
    port2.postMessage(0);`;
  await open();
  await press("deed");
  await view.evaluate(`(() => { ${wakeAsideMidway} })()`);
  await goLive();
  await until("(globalThis.earlyInputLog ?? []).length > 1");
  await Bun.sleep(300);
  const deed = { ...(await result()), num: await view.evaluate("document.getElementById('deedNum').textContent") };

  const fillIn = async () => {
    await press("text");
    await type("kept");
    await press("agreed");
    await pickLarge();
    await press("pick");
  };
  const shown = async () => ({
    ...(await result()),
    shown: await view.evaluate(
      `["text", "agreed", "size"].map((id) => document.getElementById(id)).map((field) => (field.type === "checkbox" ? field.checked : field.value)).join(" ")`,
    ),
    isNextOff: await view.evaluate("document.getElementById('next').disabled"),
  });
  await open();
  await goLive();
  release("/late-chunk");
  await fillIn();
  await view.evaluate("void delete document.documentElement.dataset.live");
  await view.reload();
  await goLive();
  const reloaded = await shown();

  await open();
  await goLive();
  //? WebKit keeps the page as it is, and a request it left behind has failed by the time it is back.
  release("/late-chunk");
  await until("document.documentElement.dataset.late === '1'");
  await fillIn();
  const filled = await shown();
  await view.evaluate("void (window.isWhole = true)");
  await view.navigate(`http://127.0.0.1:${server.port}/elsewhere`);
  await view.evaluate("setTimeout(() => history.back())");
  await until("document.getElementById('state') !== null");
  await goLive();
  const cameBack = { ...(await shown()), isWhole: await view.evaluate<boolean>("!!window.isWhole") };

  process.stdout.write(
    JSON.stringify({
      before,
      presses,
      pressedLive,
      fields,
      chosen,
      submitted,
      typedLive,
      beforeChunk,
      afterChunk,
      typedLate,
      typedOn,
      filledLate,
      composed,
      leftAndTicked,
      draft,
      deed,
      reloaded,
      filled,
      cameBack,
      errors,
    }),
  );
} finally {
  view.close();
  await server.stop(true);
}
