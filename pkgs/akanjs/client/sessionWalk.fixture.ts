import { compileFunction } from "node:vm";
import { decodeJwtPayload, websocketCredentialContract } from "akanjs/common";
import { SessionCookie } from "akanjs/fetch";
import { BrowserTab, TabSocket, WalkBrowser, WalkClock } from "./sessionWalkBrowser.fixture";
import type { SessionWalk, WalkMove, WalkPerson } from "./sessionWalkPlan.fixture";
import { type WalkDocument, WalkServer } from "./sessionWalkServer.fixture";
import type * as TabBundle from "./sessionWalkTab.fixture";

type TabExports = typeof TabBundle;
type LoadTab = (globals: Record<string, unknown>) => TabExports;

const minute = 60_000;
const appName = "sessionWalk";
const cookieName = `__Host-jwt:${appName}`;

const tabGlobals = [
  ...[
    "globalThis",
    "window",
    "document",
    "location",
    "history",
    "navigator",
    "localStorage",
    "sessionStorage",
    "process",
    "fetch",
  ],
  "WebSocket",
  ...["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "Math", "performance", "AbortSignal"],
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

interface PageOpening {
  /** The address that sends the visitor on to the page. */
  via?: WalkMove;
  /** The documents that the tab showed before. */
  past?: WalkDocument[];
  /** One that the browser kept, which it shows in place of asking the server. */
  kept?: WalkDocument;
  isBack?: boolean;
  /** The tab that shows it, where it is not a new one. */
  of?: BrowserTab;
}

/** A page of the app as `ClientBridge` starts one, which draws for whoever the server says is signed in. */
class WalkTab {
  readonly browserTab: BrowserTab;
  app!: TabExports;
  /** Whom the page was last drawn for. */
  drawnFor: string | null = null;
  /** Whom the last `akan:auth` left signed in. */
  toldOf: string | null = null;
  heard: string[] = [];
  /** How often another tab's account had the page drawn once more. */
  follows = 0;
  /** Of these, how often it was drawn for whoever is signed in already. */
  idleFollows = 0;
  /** How often `akan:auth` said that another tab moved the account. */
  toldByTabs = 0;
  documents: WalkDocument[] = [];
  /** Whether it began with the document of a session that had ended meanwhile, or that a redirect had signed out. */
  wasLeftOver = false;
  /** Whether it renewed a session that somebody else had begun before it was told of them, and so took it for its own. */
  hasRenewedForAnother = false;
  /** Whether its account moved as it was left, and it was not drawn since. */
  wasLeftOnMove = false;
  #isBack = false;
  #draws = 0;
  #askedAt = 0;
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

  async load({ via, past = [], kept, isBack = false, of }: PageOpening = {}) {
    const { browserTab: tab } = this;
    if (of) tab.session = of.session;
    this.#isBack = isBack;
    this.#askedAt = this.walker.clock.now;
    if (via && !this.#isCsr) await tab.fetch(`/walk/${via.does}`, { body: JSON.stringify(via) });
    if (!this.#isCsr) {
      const document = kept ?? ((await (await tab.fetch("/walk/page")).json()) as WalkDocument);
      this.drawnFor = document.drawnFor;
      this.documents = [...past, document];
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
    tab.window.addEventListener("akan:auth", (event) => {
      this.toldOf = this.account();
      this.toldByTabs += (event as CustomEvent<{ fromTab: boolean }>).detail.fromTab ? 1 : 0;
    });
    if (this.#isCsr) this.app.initAuth({ jwt: (await this.#storedToken()) || undefined });
    else this.app.initAuth();
    this.toldOf = this.account();
    this.wasLeftOver = !!this.drawnFor && !this.toldOf && this.walker.browser.leftBy !== "page";
    tab.onSend = (path, bearer) => {
      const of = bearer ? decodeJwtPayload<{ self: { id: string } }>(bearer).self.id : null;
      if (of && of !== this.toldOf)
        this.walker.faults.push(`a tab told of ${this.toldOf} asks ${path} with the token of ${of}`);
    };
    this.app.followTabAccount(() => {
      this.follows += 1;
      if (this.drawnFor === this.account()) this.idleFollows += 1;
      void this.#draw();
    });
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
  }

  async signOut(by: "setAuth" | "resetAuth") {
    await this.#fetch.signOut();
    if (by === "setAuth") this.app.setAuth({ jwt: null });
    else this.app.resetAuth();
    this.walker.browser.leftBy = "page";
  }

  async read() {
    const { browser } = this.walker;
    const as = this.account();
    //? A sign-out by a redirect is told, but not that it was one: the tab goes on with its token.
    const isTold = browser.leftBy !== "redirect" && this.browserTab.toldAt >= browser.movedAt;
    const people = new Set([as, browser.sessionPerson(), ...(isTold ? [] : [this.toldOf])]);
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
    const session = this.#sessionId();
    const wasOver = this.#leftMs() <= 0;
    try {
      const { jwt } = await this.#fetch.renew(ends);
      if (this.#sessionId() !== session) return;
      this.hasRenewedForAnother ||= held !== this.toldOf;
      const renewed = jwt ? decodeJwtPayload<{ selfSid: string }>(jwt).selfSid : session;
      if (renewed !== session) this.walker.browser.wasOvertaken = true;
      this.app.setAuth({ jwt });
      if (wasOver) void this.#draw();
    } catch (error) {
      //? The answer that refuses the renewal has taken the cookies away as well.
      if ((error as { statusCode?: number }).statusCode !== 401 || ![session, null].includes(this.#sessionId())) return;
      this.app.resetAuth({ sessionEnded: true });
      void this.#draw();
    }
  }

  #sessionId() {
    return this.app.getAccount<{ selfSid?: string }>().selfSid ?? null;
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
      if (draw !== this.#draws) return;
      //? What the docs ask of an app whose server ended the session, here with the page it answered.
      if (!drawnFor && this.toldOf && !this.account()) this.app.resetAuth({ sessionEnded: true });
      this.#owesDraw = false;
      this.hasRenewedForAnother = false;
      this.wasLeftOver = false;
      this.wasLeftOnMove = false;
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
      set: (line: string) => {
        if (!walker.isFormer || !line.startsWith("akan.sign-outs.")) browser.setCookie(line, { byScript: true });
      },
    });
    const localStorage = {
      getItem: (key: string) => browser.stored.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (!walker.isFormer || !key.startsWith("akan:found:")) browser.store(tab, key, value);
      },
      removeItem: (key: string) => void browser.store(tab, key, null),
    };
    const { session } = tab;
    const sessionStorage = {
      getItem: (key: string) => session.get(key) ?? null,
      setItem: (key: string, value: string) => void session.set(key, value),
      removeItem: (key: string) => void session.delete(key),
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
      sessionStorage,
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
      //? A socket waits a random while before it connects again: the same one each time that the plan is played.
      Math: Object.create(Math, { random: { value: () => (walker.lagSum % 100) / 100 } }),
      performance: {
        now: () => clock.now - this.#askedAt,
        getEntriesByType: () => [{ type: this.#isBack ? "back_forward" : "navigate" }],
      },
      history: {
        state: this.#isBack ? { __akanRouter: { key: "item", idx: 1 } } : null,
        replaceState: () => undefined,
      },
      __AKAN_DRAWN_FOR__: walker.isFormer ? undefined : this.documents.at(-1)?.stamp,
      __AKAN_SIGN_OUTS__: this.documents.at(-1)?.signOuts,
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
  /** The tabs that end where a new one does not, and those of them that could not tell. */
  readonly wrong = new Set<number>();
  readonly untold = new Set<number>();
  /** Who is signed in as it ends. */
  endsAs: string | null = null;
  readonly lagSum: number;

  constructor(
    readonly walk: SessionWalk,
    readonly load: LoadTab,
    /** Whether its tabs go without knowing whom a page was drawn for, or what the page after a redirect finds. */
    readonly isFormer: boolean,
  ) {
    this.lagSum = walk.lags.reduce((sum, ms) => sum + ms, 0);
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

  async #open(opening?: PageOpening) {
    const tab = new WalkTab(this);
    this.tabs.push(tab);
    const loading = tab.load(opening).then(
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
    } else if (move.does === "back") {
      const past = tab.documents.slice(0, Math.max(1, tab.documents.length - 1));
      const last = past.pop();
      await this.#replace(tab, { past, isBack: true, ...(move.from === "cache" ? { kept: last } : {}) });
    } else if (move.does === "reload") await this.#replace(tab, { past: tab.documents.slice(0, -1) });
    else if (move.does === "goSignIn" || move.does === "goSignOut" || move.does === "goAdmin")
      await this.#replace(tab, { via: move });
    else void this.#ask(tab, move).catch(() => undefined);
    await WalkClock.settle();
  }

  /** The tab goes on to another document. */
  async #replace(tab: WalkTab, opening: PageOpening) {
    tab.browserTab.close();
    await this.#open({ past: tab.documents, of: tab.browserTab, ...opening });
  }

  async #ask(tab: WalkTab, move: WalkMove) {
    if (move.does === "signIn") await tab.signIn(move.as).then(() => tab.go());
    else if (move.does === "signOut") await tab.signOut(move.by).then(() => tab.go());
    else if (move.does === "signInAndLeave") await tab.signIn(move.as).then(() => this.#leave(tab, move));
    else if (move.does === "signOutAndLeave") await tab.signOut("resetAuth").then(() => this.#replace(tab, {}));
    else if (move.does === "renew") await tab.renew(move.ends);
    else if (move.does === "read") await tab.read();
    else if (move.does === "save") await tab.save();
    else if (move.does === "go") await tab.go();
  }

  async #leave(tab: WalkTab, { isKept }: { isKept?: boolean }) {
    if (!isKept) return await this.#replace(tab, {});
    if (this.browser.underWay) return await tab.go();
    tab.wasLeftOnMove = true;
    await tab.browserTab.stand("away");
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
    this.endsAs = jar;
    const isDead = !!held && !fresh.drawnFor;
    for (const [idx, tab] of old.entries()) {
      const at = this.tabs.indexOf(tab);
      const isUntold = this.#isUntold(tab, jar);
      const say = (what: string, { isMissed = isUntold } = {}) => {
        this.wrong.add(at);
        if (isMissed) this.untold.add(at);
        else this.faults.push(`tab ${at} ${what}, a fresh one ${fresh.drawnFor}/${jar}`);
      };
      if (tab.account() !== jar) say(`acts for ${tab.account()}`, { isMissed: false });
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

  /**
   * What a tab cannot tell: after a redirect, a sign-out from a session that ended by itself, and a new session of the same
   * person from a renewed one; somebody else's session from its own where it renews that before it is told; and whom it was
   * drawn for where no server drew it, or for nobody.
   */
  #isUntold({ toldOf, drawnFor, hasRenewedForAnother, wasLeftOver, wasLeftOnMove }: WalkTab, jar: string | null) {
    if (!jar) return wasLeftOver || this.browser.leftBy === "redirect";
    if (wasLeftOnMove && (this.walk.kind === "csr" || !drawnFor)) return true;
    const isSignedInOnTheWay = this.walk.moves.some(({ does }) => does === "goSignIn" || does === "goAdmin");
    return toldOf === jar && (hasRenewedForAnother || (isSignedInOnTheWay && [null, jar].includes(drawnFor)));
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

  /** Of the walk played last. */
  wasOvertaken = false;
  /** How often each of its tabs was drawn once more for another tab's account. */
  follows: number[] = [];
  /** Of its tabs, those that end where a new one does not, and those of them that could not tell. */
  wrong = new Set<number>();
  untold = new Set<number>();
  endsAs: string | null = null;
  /** What following the others cost it: pages drawn once more, `akan:auth` of another tab, handshakes, and requests. */
  cost = { follows: 0, idleFollows: 0, toldByTabs: 0, handshakes: 0, asked: 0 };

  private constructor(private readonly load: LoadTab) {
    process.on("unhandledRejection", this.#onRejection);
  }

  static async start() {
    return new SessionWalker(await buildTab());
  }

  async faultOf(walk: SessionWalk, { isFormer = false, heedsAfterMs = 0 } = {}): Promise<string | null> {
    this.#rejections.length = 0;
    const running = new RunningWalk(walk, this.load, isFormer);
    running.browser.heedsAfterMs = heedsAfterMs;
    const fault = await running.run();
    const { tabs, server } = running;
    const sum = (of: (tab: WalkTab) => number) => tabs.reduce((all, tab) => all + of(tab), 0);
    this.cost = {
      follows: sum((tab) => tab.follows),
      idleFollows: sum((tab) => tab.idleFollows),
      toldByTabs: sum((tab) => tab.toldByTabs),
      handshakes: sum((tab) => tab.browserTab.handshakes),
      asked: server.asked,
    };
    this.wasOvertaken = running.browser.wasOvertaken;
    this.wrong = running.wrong;
    this.untold = running.untold;
    this.endsAs = running.endsAs;
    this.follows = running.tabs.map(({ follows }) => follows);
    const rejected = this.#rejections.length ? `unhandled: ${this.#rejections[0]}` : null;
    return fault ?? rejected;
  }

  /**
   * As `faultOf`; what a tab could not tell counts as well where it ends right, with the same person signed in, in a
   * browser that knows none of it, and wrong in this one, whichever of its requests take long: following one tab more has
   * the same request take another time.
   */
  async faultBesideFormer(walk: SessionWalk): Promise<string | null> {
    const fault = await this.faultOf(walk);
    const { wasOvertaken, untold, endsAs } = this;
    //? Cookies that a late answer brings over a newer session are the browser's to keep: no tab could tell which is meant.
    if (wasOvertaken) return null;
    if (fault) return fault;
    let worse = [...untold];
    for (let at = 0; worse.length && at < walk.lags.length; at += 1) {
      const turned = { ...walk, lags: [...walk.lags.slice(at), ...walk.lags.slice(0, at)] };
      await this.faultOf(turned);
      worse = worse.filter((tab) => this.wrong.has(tab));
      await this.faultOf(turned, { isFormer: true });
      worse = this.wasOvertaken || this.endsAs !== endsAs ? [] : worse.filter((tab) => !this.wrong.has(tab));
    }
    this.wasOvertaken = false;
    return worse.length ? `tab ${worse.join(", ")} ends where a new one does not, and did not before` : null;
  }

  stop() {
    process.off("unhandledRejection", this.#onRejection);
  }
}
