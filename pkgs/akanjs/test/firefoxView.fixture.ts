import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BrowserView, BrowserViewOptions } from "./browserView.fixture";

interface Point {
  x: number;
  y: number;
}
type Step = Record<string, unknown>;
type Reply = { type: "success"; result: unknown } | { type: "error"; error: string; message: string };

//* https://www.w3.org/TR/webdriver2/#keyboard-actions
const KEYS: Record<string, string> = {
  Backspace: "\uE003",
  Tab: "\uE004",
  Enter: "\uE007",
  Escape: "\uE00C",
  Space: " ",
  PageUp: "\uE00E",
  PageDown: "\uE00F",
  End: "\uE010",
  Home: "\uE011",
  ArrowLeft: "\uE012",
  ArrowUp: "\uE013",
  ArrowRight: "\uE014",
  ArrowDown: "\uE015",
  Delete: "\uE017",
  Shift: "\uE008",
  Control: "\uE009",
  Alt: "\uE00A",
  Meta: "\uE03D",
};
const BUTTONS: Record<string, number> = { left: 0, middle: 1, right: 2 };

//? A new profile opens the maker's own pages and calls home; its first tab is one that WebDriver may not touch.
const PREFERENCES = {
  "app.normandy.enabled": false,
  "app.update.disabledForTesting": true,
  "browser.aboutwelcome.enabled": false,
  "browser.safebrowsing.provider.mozilla.updateURL": "",
  "browser.safebrowsing.update.enabled": false,
  "browser.shell.checkDefaultBrowser": false,
  "browser.startup.homepage_override.mstone": "ignore",
  "browser.startup.page": 0,
  "datareporting.policy.dataSubmissionEnabled": false,
  "extensions.getAddons.cache.enabled": false,
  "network.captive-portal-service.enabled": false,
  "network.connectivity-service.enabled": false,
  "toolkit.telemetry.enabled": false,
};

/**
 * A headless Firefox with the methods of `Bun.WebView` the browser suites call, over WebDriver BiDi: `Bun.WebView`
 * drives WebKit and Chrome, and Firefox took the DevTools protocol out.
 */
export class FirefoxView implements BrowserView {
  static readonly #startMs = 60_000;
  readonly #console: BrowserViewOptions["console"];
  #size: { width: number; height: number };
  readonly #profile = mkdtempSync(path.join(tmpdir(), "akan-firefox-"));
  readonly #process: Bun.Subprocess<"ignore", "ignore", "pipe">;
  readonly #waiting = new Map<number, (reply: Reply) => void>();
  readonly #ready: Promise<{ socket: WebSocket; context: string }>;
  #lastId = 0;
  #at: Point = { x: 0, y: 0 };

  constructor({ width, height, preferences, console }: BrowserViewOptions) {
    this.#size = { width, height };
    this.#console = console;
    writeFileSync(
      path.join(this.#profile, "user.js"),
      Object.entries({ ...PREFERENCES, ...preferences })
        .map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`)
        .join("\n"),
    );
    this.#process = Bun.spawn(
      [FirefoxView.executable(), "--headless", "--remote-debugging-port=0", "--no-remote", "--profile", this.#profile],
      { stdin: "ignore", stdout: "ignore", stderr: "pipe" },
    );
    process.once("exit", () => this.#process.kill());
    this.#ready = this.#open();
    this.#ready.catch(() => undefined);
  }

  /** `AKAN_FIREFOX_PATH`, else the one on PATH, else the app of a Mac. */
  static executable(): string {
    const declared = process.env.AKAN_FIREFOX_PATH ?? Bun.which("firefox");
    if (declared) return declared;
    const app = "/Applications/Firefox.app/Contents/MacOS/firefox";
    if (existsSync(app)) return app;
    throw new Error("No Firefox on PATH: install one, or name it in AKAN_FIREFOX_PATH.");
  }

  async #open() {
    const socket = new WebSocket(`${await this.#address()}/session`);
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error("Firefox did not take the WebDriver BiDi socket"));
    });
    socket.onmessage = ({ data }) => this.#hear(JSON.parse(String(data)));
    socket.onclose = () => {
      for (const answer of this.#waiting.values())
        answer({ type: "error", error: "closed", message: "Firefox has ended" });
      this.#waiting.clear();
    };
    await this.#ask(socket, "session.new", { capabilities: {} });
    await this.#ask(socket, "session.subscribe", { events: ["log.entryAdded"] });
    const { context } = await this.#ask<{ context: string }>(socket, "browsingContext.create", { type: "tab" });
    await this.#ask(socket, "browsingContext.setViewport", { context, viewport: this.#size });
    return { socket, context };
  }

  async #address(): Promise<string> {
    let heard = "";
    const lines = this.#process.stderr.pipeThrough(new TextDecoderStream()).getReader();
    const late = setTimeout(() => this.#process.kill(), FirefoxView.#startMs);
    for (;;) {
      const { done, value } = await lines.read();
      if (done) throw new Error(`Firefox did not open its WebDriver BiDi port: ${heard}`);
      heard += value;
      const address = /WebDriver BiDi listening on (ws:\S+)/.exec(heard)?.[1];
      if (!address) continue;
      clearTimeout(late);
      //? Read on: a pipe nobody empties would stop the browser once it is full.
      void (async () => {
        while (!(await lines.read()).done);
      })().catch(() => undefined);
      return address;
    }
  }

  #hear(message: { id?: number; method?: string; params?: Record<string, unknown> } & Partial<Reply>) {
    if (message.id !== undefined) {
      this.#waiting.get(message.id)?.(message as Reply);
      this.#waiting.delete(message.id);
      return;
    }
    const { type, method, args, text } = (message.params ?? {}) as {
      type?: string;
      method?: string;
      args?: { value?: unknown }[];
      text?: string;
    };
    if (type === "console" && method) this.#console?.(method, ...(args?.map(({ value }) => value) ?? [text]));
  }

  async #ask<Result>(socket: WebSocket, method: string, params: object): Promise<Result> {
    this.#lastId += 1;
    const id = this.#lastId;
    const reply = await new Promise<Reply>((resolve) => {
      this.#waiting.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
    if (reply.type === "error") throw new Error(`${method}: ${reply.error}: ${reply.message}`);
    return reply.result as Result;
  }

  async #send<Result>(method: string, params: object = {}): Promise<Result> {
    const { socket, context } = await this.#ready;
    return await this.#ask<Result>(socket, method, { context, ...params });
  }

  async #perform(...actions: object[]) {
    await this.#send("input.performActions", { actions });
  }

  async #press(texts: string[], modifiers: string[] = []) {
    const down = (value: string) => ({ type: "keyDown", value });
    const up = (value: string) => ({ type: "keyUp", value });
    const held = modifiers.map((name) => KEYS[name] ?? name);
    await this.#perform({
      type: "key",
      id: "keys",
      actions: [...held.map(down), ...texts.flatMap((text) => [down(text), up(text)]), ...held.map(up)],
    });
  }

  async #point(pointerType: "mouse" | "touch", at: Point | undefined, ...actions: Step[]) {
    //? WebDriver refuses a point outside the window, where a finger's way ends at its edge.
    const inside = (length: number, edge: number) => Math.round(Math.min(Math.max(length, 0), edge - 1));
    if (at) this.#at = { x: inside(at.x, this.#size.width), y: inside(at.y, this.#size.height) };
    await this.#perform({
      type: "pointer",
      id: pointerType,
      parameters: { pointerType },
      actions: [...(at ? [{ type: "pointerMove", ...this.#at }] : []), ...actions],
    });
  }

  async navigate(url: string) {
    await this.#send("browsingContext.navigate", { url, wait: "complete" });
  }

  async reload() {
    await this.#send("browsingContext.reload", { wait: "complete" });
  }

  async evaluate<Result = unknown>(expression: string): Promise<Result> {
    const { context } = await this.#ready;
    const answer = await this.#send<
      | { type: "success"; result: { value?: string } }
      | { type: "exception"; exceptionDetails: { text: string; stackTrace: unknown } }
    >("script.evaluate", {
      expression: `(async () => JSON.stringify(await (${expression.trim().replace(/;$/, "")}\n)))()`,
      target: { context },
      awaitPromise: true,
    });
    if (answer.type === "exception") throw new Error(answer.exceptionDetails.text);
    return (answer.result.value === undefined ? undefined : JSON.parse(answer.result.value)) as Result;
  }

  async press(key: string, { modifiers = [] }: Bun.WebView.PressOptions = {}) {
    await this.#press([KEYS[key] ?? key], modifiers);
  }

  async type(text: string) {
    await this.#press([...text]);
  }

  async click(target: string | number, y?: number | object) {
    const at =
      typeof target === "number"
        ? { x: target, y: Number(y) }
        : await this.evaluate<Point>(`(() => {
            const found = document.querySelector(${JSON.stringify(target)});
            found.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
            const box = found.getBoundingClientRect();
            return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
          })()`);
    await this.#point("mouse", at, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 });
  }

  async scroll(deltaX: number, deltaY: number) {
    await this.#perform({ type: "wheel", id: "wheel", actions: [{ type: "scroll", ...this.#at, deltaX, deltaY }] });
  }

  async resize(width: number, height: number) {
    this.#size = { width, height };
    await this.#send("browsingContext.setViewport", { viewport: { width, height } });
  }

  /** The DevTools commands the suites send, each as what WebDriver BiDi has for it. */
  async cdp<Result = unknown>(method: string, params: Record<string, unknown> = {}): Promise<Result> {
    const { type, x, y, button = "left", touchPoints, text, url } = params;
    if (method === "Page.navigate") await this.#send("browsingContext.navigate", { url, wait: "none" });
    else if (method === "Input.insertText") await this.type(String(text));
    else if (method === "Input.dispatchMouseEvent") {
      const step = { mousePressed: "pointerDown", mouseReleased: "pointerUp" }[String(type)];
      const held = step ? [{ type: step, button: BUTTONS[String(button)] ?? 0 }] : [];
      await this.#point("mouse", { x: Number(x), y: Number(y) }, ...held);
    } else if (method === "Input.dispatchTouchEvent") {
      const step = { touchStart: "pointerDown", touchEnd: "pointerUp" }[String(type)];
      const [finger] = touchPoints as Point[];
      await this.#point("touch", finger, ...(step ? [{ type: step, button: 0 }] : []));
    } else if (method === "Emulation.setDeviceMetricsOverride")
      await this.resize(Number(params.width), Number(params.height));
    else if (method === "Page.printToPDF") return await this.#send<Result>("browsingContext.print", {});
    //? A finger of WebDriver's needs no emulation to be one.
    else if (method !== "Emulation.setTouchEmulationEnabled") throw new Error(`Firefox has no answer to ${method}`);
    return {} as Result;
  }

  async close() {
    this.#process.kill();
    await this.#process.exited;
    await rm(this.#profile, { recursive: true, force: true });
  }
}
