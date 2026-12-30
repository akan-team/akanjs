import { compileFunction } from "node:vm";
import { decodeJwtPayload, websocketCredentialContract } from "akanjs/common";
import { SessionCookie } from "akanjs/fetch";
import { BrowserTab, TabSocket, WalkBrowser, WalkClock } from "./sessionWalkBrowser.fixture";
import type { SessionWalk, WalkMove, WalkPerson } from "./sessionWalkPlan.fixture";
import { WalkServer } from "./sessionWalkServer.fixture";
import type * as TabBundle from "./sessionWalkTab.fixture";

type TabExports = typeof TabBundle;
type LoadTab = (globals: Record<string, unknown>) => TabExports;

const minute = 60_000;
const appName = "sessionWalk";
const cookieName = `__Host-jwt:${appName}`;

const tabGlobals = [
  ...["globalThis", "window", "document", "location", "navigator", "localStorage", "process", "fetch", "WebSocket"],
  ...["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance", "AbortSignal"],
] as const;

/** Builds what a tab runs once; each tab then evaluates its own copy, with its own globals. */
const buildTab = async (): Promise<LoadTab> => {
  const built = await Bun.build({
    entrypoints: [`${import.meta.dir}/sessionWalkTab.fixture.ts`],
    target: "browser",
    format: "cjs",
    minify: { syntax: true, whitespace: true, identifiers: false },
  });
  const code = await (built.outputs[0] as Bun.BuildArtifact).text();
  const named = ["module", "exports", "require", ...tabGlobals];
  const run = compileFunction(code, named) as (...args: unknown[]) => void;
  return (globals) => {
    const module = { exports: {} as TabExports };
    run(module, module.exports, () => ({}), ...tabGlobals.map((name) => globals[name]));
    return module.exports;
  };
};

const signals = {
  walk: {
    endpoint: {
      whoami: { type: "query", args: [], returns: { refName: "Any", nullable: true } },
      mine: { type: "query", args: [], returns: { refName: "Any", nullable: true } },
      save: {
        type: "mutation",
        args: [{ type: "body", name: "text", refName: "String" }],
        returns: { refName: "Any", nullable: true },
      },
      signIn: {
        type: "mutation",
        args: [{ type: "body", name: "as", refName: "String" }],
        returns: { refName: "Any" },
      },
      signOut: { type: "mutation", args: [], returns: { refName: "Any" } },
      renew: {
        type: "mutation",
        args: [{ type: "body", name: "ends", refName: "String", nullable: true }],
        returns: { refName: "Any" },
      },
      noti: { type: "pubsub", args: [{ type: "room", name: "of", refName: "String" }], returns: { refName: "Any" } },
      news: { type: "pubsub", args: [], returns: { refName: "Any" } },
    },
  },
};

type Calls = Record<"whoami" | "mine" | "signOut", () => Promise<unknown>> & {
  save: (text: string) => Promise<unknown>;
  signIn: (as: string) => Promise<{ jwt: string | null }>;
  renew: (ends: string | null) => Promise<{ jwt: string | null }>;
  subscribeNoti: (of: string, handle: (of: unknown) => void) => () => void;
  subscribeNews: (handle: () => void) => () => void;
};

/** A page of the app as `ClientBridge` starts one, which draws for whoever the server says is signed in. */
class WalkTab {
  readonly browserTab: BrowserTab;
  app!: TabExports;
  /** Whom the page was last drawn for. */
  drawnFor: string | null = null;
  /** Whom the last `akan:auth` left signed in. */
  toldOf: string | null = null;
  heard: string[] = [];
  #draws = 0;
  #owesDraw = false;
  #fetch!: Calls;
  #leaveRoom: (() => void) | null = null;
  #renewing: Promise<void> | null = null;

  constructor(private readonly walker: RunningWalk) {
    this.browserTab = new BrowserTab(walker.browser);
  }

  get #isCsr() {
    return this.walker.walk.kind === "csr";
  }

  account(): string | null {
    return this.app.getAccount<{ self?: { id: string } }>().self?.id ?? null;
  }

  async load() {
    const { browserTab: tab } = this;
    if (!this.#isCsr) {
      const page = await tab.fetch("/walk/page");
      this.drawnFor = (await page.json()) as string | null;
    }
    this.app = this.walker.load(this.#globals());
    const client = new this.app.FetchClient(
      `https://${this.#isCsr ? "api.example" : "walk.example"}/api`,
      {},
      signals as never,
    );
    this.#fetch = client.handler as unknown as Calls;
    const fetch = { instance: client, setJwt: client.setJwt.bind(client), ws: client.ws };
    this.app.registerClientRuntime({ fetch } as never);
    tab.window.addEventListener("akan:auth", () => {
      this.toldOf = this.account();
    });
    if (this.#isCsr) this.app.initAuth({ jwt: (await this.#storedToken()) || undefined });
    else this.app.initAuth();
    this.toldOf = this.account();
    tab.onSend = (path, bearer) => {
      const of = bearer ? decodeJwtPayload<{ self: { id: string } }>(bearer).self.id : null;
      if (of && of !== this.toldOf)
        this.walker.faults.push(`a tab told of ${this.toldOf} asks ${path} with the token of ${of}`);
    };
    this.app.followTabAccount(() => void this.#draw());
    tab.window.addEventListener("online", () => this.drawOwed());
    client.ws.configure({ onCredentialExpired: () => (this.#pageRenews ? this.renew() : undefined) });
    client.connectOnUse();
    this.#fetch.subscribeNews(() => this.heard.push("news"));
    //? A page asked for with a token that had ended came signed out, and an app that renews in the page asks again.
    if (this.#isCsr || (this.#pageRenews && !this.drawnFor && this.account())) await this.#draw();
    else this.#join();
    this.#watchExpiry();
  }

  async signIn(as: WalkPerson) {
    const { jwt } = await this.#fetch.signIn(as);
    this.app.setAuth({ jwt });
    await this.#draw();
  }

  async signOut(by: "setAuth" | "resetAuth") {
    await this.#fetch.signOut();
    if (by === "setAuth") this.app.setAuth({ jwt: null });
    else this.app.resetAuth();
    await this.#draw();
  }

  async read() {
    const { browser } = this.walker;
    const as = this.account();
    const people = new Set([as, browser.sessionPerson()]);
    const stop = browser.watch((person) => people.add(person));
    const answered = (await this.#fetch.mine()) as string | null;
    stop();
    if (answered && !people.has(answered))
      this.walker.faults.push(`a read asked by ${as} was answered for ${answered}`);
  }

  async save() {
    await this.#fetch.save("a text");
  }

  async go() {
    await this.#draw();
  }

  whoami() {
    return this.#fetch.whoami();
  }

  /** Asks for a new token as an app does: once at a time, and heeded only while the same person is signed in. */
  renew(ends: "lost" | "failed" | null = null) {
    this.#renewing ??= this.#renew(ends).finally(() => {
      this.#renewing = null;
    });
    return this.#renewing;
  }

  async #renew(ends: "lost" | "failed" | null) {
    const held = this.account();
    if (!held) return;
    const wasOver = this.#leftMs() <= 0;
    try {
      const { jwt } = await this.#fetch.renew(ends);
      if (this.account() !== held) return;
      this.app.setAuth({ jwt });
      if (wasOver) void this.#draw();
    } catch (error) {
      //? The answer that refuses the renewal has taken the cookies away as well.
      if ((error as { statusCode?: number }).statusCode !== 401 || ![held, null].includes(this.account())) return;
      this.app.resetAuth({ sessionEnded: true });
      void this.#draw();
    }
  }

  get #pageRenews() {
    return this.walker.walk.renews !== "server";
  }

  /** A page alone in renewing its session does so before it asks for anything. */
  get #hasEnded() {
    return this.#pageRenews && !!this.account() && this.#leftMs() <= 0;
  }

  #leftMs() {
    const token = this.app.getAuthToken() ?? this.walker.browser.read(`${cookieName}.claims`);
    const endsAt = token ? websocketCredentialContract.expiresAtOf(token) : null;
    return (endsAt ?? Number.POSITIVE_INFINITY) - this.walker.clock.now;
  }

  #watchExpiry() {
    if (!this.#pageRenews) return;
    const look = () => {
      if (this.account() && this.#leftMs() < minute / 2) void this.renew();
    };
    const again = () =>
      this.browserTab.after(minute / 6, () => {
        look();
        again();
      });
    again();
    this.browserTab.document.addEventListener("visibilitychange", () => {
      if (this.browserTab.document.visibilityState === "visible") look();
    });
  }

  async #draw() {
    this.#draws += 1;
    const draw = this.#draws;
    try {
      if (this.#hasEnded) await this.renew();
      if (draw !== this.#draws) return;
      if (this.#hasEnded) throw new Error("the session could not be renewed");
      const drawnFor = (await (this.#isCsr ? this.#fetch.whoami() : this.#askPage())) as string | null;
      //? What the docs ask of an app whose server ended the session, here with the page it answered.
      if (!drawnFor && this.toldOf && !this.account()) this.app.resetAuth({ sessionEnded: true });
      if (draw !== this.#draws) return;
      this.#owesDraw = false;
      this.drawnFor = drawnFor;
      this.#join();
    } catch {
      //? The page stays as it was, and is asked for again once the line is back.
      if (draw === this.#draws) this.#owesDraw = true;
    }
  }

  async #askPage(): Promise<unknown> {
    const answer = await this.app.fetchRscNavigationResponse("/en", { currentRouterState: null });
    return answer.type === "response" ? await answer.response.json() : null;
  }

  drawOwed() {
    if (this.#owesDraw) void this.#draw();
  }

  #join() {
    this.#leaveRoom?.();
    this.#leaveRoom = this.drawnFor
      ? this.#fetch.subscribeNoti(this.drawnFor, (of) => this.heard.push(`noti of ${of as string}`))
      : null;
  }

  async #storedToken() {
    return this.walker.browser.stored.get(`jwt:${appName}`);
  }

  #globals(): Record<string, unknown> {
    const { browserTab: tab, walker } = this;
    const { browser, clock } = walker;
    const window = tab.window as EventTarget & Record<string, unknown>;
    const document = Object.defineProperty(tab.document, "cookie", {
      get: () => browser.header({ asScript: true }),
      set: (line: string) => void browser.setCookie(line, { byScript: true }),
    });
    const localStorage = {
      getItem: (key: string) => browser.stored.get(key) ?? null,
      setItem: (key: string, value: string) => void browser.store(tab, key, value),
      removeItem: (key: string) => void browser.store(tab, key, null),
    };
    const every = (ms: number, run: () => void) => {
      const timer = { cancel: () => undefined as void };
      const again = () => {
        timer.cancel = tab.after(ms, () => {
          again();
          run();
        });
      };
      again();
      return timer;
    };
    const cancel = (timer?: { cancel: () => void }) => timer?.cancel();
    class TabDate extends Date {
      constructor(...args: [] | [number | string | Date]) {
        super(...((args.length ? args : [clock.now]) as [number]));
      }
      static override now = () => clock.now;
    }
    const Socket = class extends TabSocket {
      constructor() {
        super(tab);
      }
    };
    const env = {
      ...{ AKAN_PUBLIC_APP_NAME: appName, AKAN_PUBLIC_REPO_NAME: "walk", AKAN_PUBLIC_SERVE_DOMAIN: "example" },
      ...{ AKAN_PUBLIC_ENV: "testing", AKAN_PUBLIC_OPERATION_MODE: "cloud", AKAN_PUBLIC_LOG_LEVEL: "error" },
      AKAN_PUBLIC_RENDER_ENV: this.#isCsr ? "csr" : "ssr",
    };
    const globals: Record<string, unknown> = {
      document,
      localStorage,
      location: new URL("https://walk.example/en"),
      navigator: { onLine: true },
      process: { env, browser: true },
      fetch: tab.fetch,
      WebSocket: Socket,
      setTimeout: (run: () => void, ms?: number) => ({ cancel: tab.after(ms, run), unref: () => undefined }),
      clearTimeout: cancel,
      setInterval: (run: () => void, ms: number) => every(ms, run),
      clearInterval: cancel,
      Date: TabDate,
      performance: { now: () => clock.sinceStart },
      AbortSignal: Object.assign(Object.create(AbortSignal) as object, {
        timeout: (ms: number) => {
          const limit = new AbortController();
          tab.after(ms, () => limit.abort(new DOMException("The request timed out.", "TimeoutError")));
          return limit.signal;
        },
      }),
    };
    for (const [name, value] of Object.entries(globals)) window[name] = value;
    return { ...globals, window, globalThis: window };
  }
}

/** One walk while it runs. */
class RunningWalk {
  readonly clock = new WalkClock();
  readonly server: WalkServer;
  readonly browser: WalkBrowser;
  readonly tabs: WalkTab[] = [];
  readonly faults: string[] = [];

  constructor(
    readonly walk: SessionWalk,
    readonly load: LoadTab,
  ) {
    this.server = new WalkServer(() => this.clock.now, this.clock.after, walk);
    this.browser = new WalkBrowser(this.clock, this.server, walk.lags);
  }

  async run(): Promise<string | null> {
    const { walk } = this;
    if (walk.opensAs) this.#signInBefore(walk.opensAs);
    for (let tab = 0; tab < walk.tabs; tab += 1) await this.#open();
    await this.#rest();
    for (const move of walk.moves) {
      if (move.after === "rest") await this.#rest();
      else await this.clock.pass(move.after);
      await this.#make(move);
      for (const ms of [5, 30, 90, 250, 1_000]) this.clock.after(ms, () => this.server.publish());
    }
    return await this.#end();
  }

  #signInBefore(as: WalkPerson) {
    const jwt = this.server.begin(as);
    if (this.walk.kind === "csr") this.browser.stored.set(`jwt:${appName}`, jwt);
    else if (this.walk.kind === "page") this.browser.setCookie(`${cookieName}=${jwt}`);
    else for (const line of SessionCookie.issue(jwt)) this.browser.setCookie(line);
  }

  async #open() {
    const tab = new WalkTab(this);
    this.tabs.push(tab);
    const loading = tab.load().then(
      () => true,
      () => false,
    );
    return { tab, loading };
  }

  async #make(move: WalkMove) {
    const { browser } = this;
    if (move.does === "revoke") return this.server.revoke((_, { as }) => as === move.as);
    if (move.does === "offline") {
      browser.isOnline = false;
      for (const { browserTab } of this.tabs) browserTab.dropSockets();
      return await WalkClock.settle();
    }
    if (move.does === "online") return await this.#online();
    if (move.does === "open") return void (this.tabs.length < 5 && (await this.#open()));
    const open = this.tabs.filter(({ browserTab }) => browserTab.state !== "gone");
    const tab = open[move.tab % Math.max(1, open.length)];
    if (!tab) return;
    const { browserTab } = tab;
    if (move.does === "wake" || move.does === "comeBack") return await browserTab.resume();
    if (browserTab.state !== "running" || !tab.app) return;
    if (move.does === "sleep") return await browserTab.stand("asleep");
    //? A browser keeps no page whose requests are still out.
    if (move.does === "leave") return browser.underWay ? undefined : await browserTab.stand("away");
    if (move.does === "dropSocket") browserTab.dropSockets();
    else if (move.does === "close") {
      if (open.length > 1) browserTab.close();
    } else if (move.does === "reload") {
      browserTab.close();
      await this.#open();
    } else void this.#ask(tab, move).catch(() => undefined);
    await WalkClock.settle();
  }

  async #ask(tab: WalkTab, move: WalkMove) {
    if (move.does === "signIn") await tab.signIn(move.as);
    else if (move.does === "signOut") await tab.signOut(move.by);
    else if (move.does === "renew") await tab.renew(move.ends);
    else if (move.does === "read") await tab.read();
    else if (move.does === "save") await tab.save();
    else if (move.does === "go") await tab.go();
  }

  async #online() {
    this.browser.isOnline = true;
    for (const { browserTab } of this.tabs) browserTab.hear(new Event("online"));
    await WalkClock.settle();
  }

  /** Until nothing has been under way for half a second, or a minute has passed. */
  async #rest() {
    for (let quiet = 0, passed = 0; quiet < 10 && passed < 1_200; passed += 1) {
      await this.clock.pass(50);
      quiet = this.browser.underWay ? 0 : quiet + 1;
    }
  }

  async #end(): Promise<string | null> {
    await this.#online();
    for (const { browserTab } of this.tabs) await browserTab.resume();
    await this.#rest();
    for (const tab of this.#running()) tab.drawOwed();
    await this.#rest();
    const asked = () => this.server.asked + this.browser.tabs.reduce((sum, tab) => sum + tab.handshakes, 0);
    const before = asked();
    const quietMs = 3 * minute;
    await this.clock.pass(quietMs);
    const inQuiet = asked() - before;
    if (this.walk.renews !== "page") for (const tab of this.#running()) void tab.go();
    await this.#rest();
    if (inQuiet > 40) this.faults.push(`${inQuiet} requests and handshakes in three quiet minutes`);
    const held = this.browser.sessionPerson();
    const { tab: fresh, loading } = await this.#open();
    await this.#rest();
    if (!(await loading)) return "the fresh tab did not load";
    const old = this.#running().filter((tab) => tab !== fresh);
    const probes = await this.#probe(old);
    this.server.publish();
    for (const tab of old) tab.heard = [];
    await this.#rest();
    this.server.publish();
    await this.#rest();
    const jar = fresh.account();
    const isDead = !!held && !fresh.drawnFor;
    for (const [idx, tab] of old.entries()) {
      const at = this.tabs.indexOf(tab);
      const say = (what: string) => this.faults.push(`tab ${at} ${what}, a fresh one ${fresh.drawnFor}/${jar}`);
      if (tab.account() !== jar) say(`acts for ${tab.account()}`);
      //? The server ended the session and took it away with the new tab's page at the latest: the next call says so.
      if (isDead) continue;
      if (tab.toldOf !== jar) say(`was told of ${tab.toldOf}`);
      if (tab.drawnFor !== fresh.drawnFor) say(`is drawn for ${tab.drawnFor}`);
      if (probes[idx] !== fresh.drawnFor) say(`calls as ${probes[idx]}`);
      const heard = [...new Set(tab.heard)].sort().join(", ");
      const due = ["news", ...(tab.drawnFor ? [`noti of ${tab.drawnFor}`] : [])].join(", ");
      if (heard !== due) say(`hears ${heard || "nothing"} instead of ${due}`);
    }
    return this.faults.length ? this.faults.join("; ") : null;
  }

  async #probe(tabs: WalkTab[]) {
    const probes = Promise.all(tabs.map((tab) => tab.whoami().catch((error: unknown) => String(error))));
    await this.#rest();
    return await probes;
  }

  #running() {
    return this.tabs.filter(({ browserTab, app }) => browserTab.state === "running" && app);
  }
}

export class SessionWalker {
  readonly #rejections: string[] = [];
  readonly #onRejection = (error: unknown) => void this.#rejections.push(String((error as Error)?.stack ?? error));

  private constructor(private readonly load: LoadTab) {
    process.on("unhandledRejection", this.#onRejection);
  }

  static async start() {
    return new SessionWalker(await buildTab());
  }

  async faultOf(walk: SessionWalk): Promise<string | null> {
    this.#rejections.length = 0;
    const fault = await new RunningWalk(walk, this.load).run();
    const rejected = this.#rejections.length ? `unhandled: ${this.#rejections[0]}` : null;
    return fault ?? rejected;
  }

  stop() {
    process.off("unhandledRejection", this.#onRejection);
  }
}
