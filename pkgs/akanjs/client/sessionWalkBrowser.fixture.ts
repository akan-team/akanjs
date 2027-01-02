import { decodeJwtPayload } from "akanjs/common";
import { CookieJar } from "../common/cookieJar";
import { HeldSocket, type WalkAnswer, type WalkFrame, type WalkServer } from "./sessionWalkServer.fixture";

interface Task {
  at: number;
  order: number;
  run: () => void;
}

/** The clock of a walk. What is due runs one task at a time, each with all it promised done before the next. */
export class WalkClock {
  now = 1_900_000_000_000;
  #order = 0;
  #tasks: Task[] = [];

  readonly after = (ms: number, run: () => void) => {
    this.#order += 1;
    const task = { at: this.now + Math.max(0, ms), order: this.#order, run };
    const at = this.#tasks.findLastIndex((each) => each.at <= task.at);
    this.#tasks.splice(at + 1, 0, task);
    return () => {
      const held = this.#tasks.indexOf(task);
      if (held >= 0) this.#tasks.splice(held, 1);
    };
  };

  async pass(ms: number, isOver: () => boolean = () => false) {
    const until = this.now + ms;
    await WalkClock.settle();
    while (!isOver()) {
      const [next] = this.#tasks;
      if (!next || next.at > until) {
        this.now = until;
        return;
      }
      this.#tasks.shift();
      this.now = next.at;
      next.run();
      await WalkClock.settle();
    }
  }

  static async settle() {
    for (let turn = 0; turn < 3; turn += 1) await new Promise<void>((resolve) => void setImmediate(resolve));
  }
}

interface KeptCookie {
  value: string;
  isHttpOnly: boolean;
}

/** What the tabs of one browser share: its cookies, its storage, and the line to the server. */
export class WalkBrowser {
  readonly #cookies = new Map<string, KeptCookie>();
  readonly stored = new Map<string, string>();
  readonly tabs: BrowserTab[] = [];
  isOnline = true;
  readonly #watchers = new Set<(person: string | null) => void>();
  /** Requests, handshakes and messages between tabs that have not arrived. */
  underWay = 0;
  /** How nobody came to be signed in: a person signed out on a page, or on the way to one, or the session ended. */
  leftBy: "page" | "redirect" | "end" | null = null;
  /** Whether an answer brought back a session, or ended one, over what the browser was given since it was asked for. */
  wasOvertaken = false;
  /** When the session came to name whom it names. */
  movedAt = 0;
  /** How long a tab takes to act on what another one told it, as a client at fault would. */
  heedsAfterMs = 0;
  #named: string | null = null;
  #lag = 0;

  constructor(
    readonly clock: WalkClock,
    readonly server: WalkServer,
    private readonly lags: number[],
  ) {}

  lag() {
    this.#lag += 1;
    return this.lags[(this.#lag - 1) % this.lags.length] ?? 10;
  }

  header({ asScript = false } = {}) {
    return [...this.#cookies]
      .filter(([, { isHttpOnly }]) => !asScript || !isHttpOnly)
      .map(([name, { value }]) => `${name}=${value}`)
      .join("; ");
  }

  /** Tells of whoever the jar names from here on. */
  watch(tell: (person: string | null) => void) {
    this.#watchers.add(tell);
    return () => void this.#watchers.delete(tell);
  }

  /** Whom the session names that the browser keeps. */
  sessionPerson() {
    return this.#session()?.self.id ?? null;
  }

  sessionId() {
    return this.#session()?.selfSid ?? null;
  }

  #session() {
    const jwt = this.read("__Host-jwt:sessionWalk") ?? this.stored.get("jwt:sessionWalk");
    return jwt ? decodeJwtPayload<{ self: { id: string }; selfSid: string }>(jwt) : null;
  }

  read(name: string) {
    return CookieJar.parse(this.header()).read(name).value;
  }

  setCookie(line: string, { byScript = false } = {}) {
    const [pair = "", ...attributes] = line.split(";").map((part) => part.trim());
    const name = pair.slice(0, pair.indexOf("="));
    const isHttpOnly = attributes.some((part) => /^httponly$/i.test(part));
    if (byScript && (isHttpOnly || this.#cookies.get(name)?.isHttpOnly)) return;
    const isOver = attributes.some((part) => /^max-age=(0|-)/i.test(part) || /^expires=thu, 01 jan 1970/i.test(part));
    if (isOver) this.#cookies.delete(name);
    else this.#cookies.set(name, { value: pair.slice(name.length + 1), isHttpOnly });
    this.#tellWatchers();
  }

  /** Keeps the cookies of an answer from `path` that was asked for with the session `askedWith`. */
  receive(path: string, setCookies: string[], askedWith: string | null) {
    const before = this.sessionId();
    for (const line of setCookies) this.setCookie(line);
    const now = this.sessionId();
    if (before !== askedWith && now !== before) this.wasOvertaken = true;
    if (before && !now) this.leftBy ??= path === "/goSignOut" ? "redirect" : "end";
  }

  #tellWatchers() {
    const person = this.sessionPerson();
    if (person !== this.#named) this.movedAt = this.clock.now;
    this.#named = person;
    if (this.sessionId()) this.leftBy = null;
    for (const tell of this.#watchers) tell(person);
  }

  store(from: BrowserTab, key: string, value: string | null) {
    const oldValue = this.stored.get(key) ?? null;
    if (oldValue === value) return;
    if (value === null) this.stored.delete(key);
    else this.stored.set(key, value);
    this.#tellWatchers();
    for (const tab of this.tabs)
      if (tab !== from)
        this.travels(1, () => tab.hear(Object.assign(new Event("storage"), { key, oldValue, newValue: value })));
  }

  travels(ms: number, arrive: () => void) {
    this.underWay += 1;
    return this.clock.after(ms, () => {
      this.underWay -= 1;
      arrive();
    });
  }
}

/** One tab at the browser's side: what runs in it waits while it stands still, and never runs once it is gone. */
export class BrowserTab {
  state: "running" | "asleep" | "away" | "gone" = "running";
  readonly #parked: (() => void)[] = [];
  readonly window = new EventTarget();
  readonly document = Object.assign(new EventTarget(), { visibilityState: "visible" as "visible" | "hidden" });
  readonly #sockets = new Set<TabSocket>();
  /** The tab's own storage, which the next document of it has as well. */
  session = new Map<string, string>();
  onSend = (_path: string, _bearer: string | null) => undefined as void;
  handshakes = 0;
  /** When another tab last told this one of the account. */
  toldAt = -1;

  constructor(readonly browser: WalkBrowser) {
    browser.tabs.push(this);
  }

  /** Runs `run` as a task of this tab. */
  task(run: () => void) {
    if (this.state === "running") run();
    else if (this.state !== "gone") this.#parked.push(run);
  }

  hear(event: Event) {
    //? A page in the back/forward cache is sent no storage event while it is away.
    if (this.state === "away") return;
    this.task(() => {
      const { key, newValue } = event as StorageEvent;
      const isTold = !!newValue && /^akan:(account|found):/.test(key ?? "");
      if (isTold) this.toldAt = this.browser.clock.now;
      const { heedsAfterMs } = this.browser;
      if (isTold && heedsAfterMs) this.after(heedsAfterMs, () => void this.window.dispatchEvent(event));
      else this.window.dispatchEvent(event);
    });
  }

  async stand(state: "asleep" | "away") {
    if (this.state !== "running") return;
    this.document.visibilityState = "hidden";
    this.document.dispatchEvent(new Event("visibilitychange"));
    await WalkClock.settle();
    this.state = state;
    if (state === "away") for (const socket of this.#sockets) socket.drop(1006);
  }

  async resume() {
    if (this.state !== "asleep" && this.state !== "away") return;
    const wasAway = this.state === "away";
    this.state = "running";
    for (const run of this.#parked.splice(0)) {
      run();
      await WalkClock.settle();
    }
    this.document.visibilityState = "visible";
    this.document.dispatchEvent(new Event("visibilitychange"));
    await WalkClock.settle();
    if (wasAway) this.window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  }

  close() {
    this.state = "gone";
    this.#parked.length = 0;
    for (const socket of this.#sockets) socket.drop(1001);
    const { tabs } = this.browser;
    if (tabs.includes(this)) tabs.splice(tabs.indexOf(this), 1);
  }

  dropSockets() {
    for (const socket of this.#sockets) socket.drop(1006);
  }

  opened(socket: TabSocket) {
    this.handshakes += 1;
    this.#sockets.add(socket);
  }

  ended(socket: TabSocket) {
    this.#sockets.delete(socket);
  }

  readonly after = (ms = 0, run: () => void) => this.browser.clock.after(ms, () => this.task(run));

  readonly fetch = (url: string | URL, init: RequestInit & { ends?: "lost" | "failed" } = {}): Promise<Response> => {
    const { browser } = this;
    const { promise, resolve, reject } = Promise.withResolvers<Response>();
    const refuse = (error: unknown) => this.task(() => reject(error));
    init.signal?.addEventListener("abort", () => refuse(init.signal?.reason));
    const path = new URL(String(url), "https://walk.example").pathname.replace(/^\/api/, "").replace(/^\/walk/, "");
    const authorization = new Headers(init.headers).get("authorization");
    const bearer = authorization?.replace(/^Bearer /, "") ?? null;
    const isOwnOrigin = new URL(String(url), "https://walk.example").host === "walk.example";
    const cookie = isOwnOrigin ? browser.header() : "";
    const isLost = !browser.isOnline;
    const askedWith = browser.sessionId();
    this.onSend(path, bearer);
    browser.travels(browser.lag(), () => {
      if (isLost || !browser.isOnline) return refuse(new TypeError("Failed to fetch"));
      const body = typeof init.body === "string" ? (JSON.parse(init.body) as object) : {};
      const { ends, ...asked } = body as { ends?: string };
      const answer: WalkAnswer =
        ends === "failed"
          ? { status: 500, body: { error: "base.error.unknown", statusCode: 500 }, setCookies: [] }
          : browser.server.answer({ path, cookie, bearer, body: asked });
      browser.travels(browser.lag(), () => {
        if (ends === "lost" || !browser.isOnline) return refuse(new TypeError("Failed to fetch"));
        if (this.state !== "gone") browser.receive(path, answer.setCookies, askedWith);
        this.task(() => resolve(Response.json(answer.body, { status: answer.status })));
      });
    });
    return promise;
  };
}

/** A tab's WebSocket, whose frames keep their order both ways. */
export class TabSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readyState = 0;
  binaryType = "blob";
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  #held: HeldSocket | null = null;
  readonly #lastAt = { up: 0, down: 0 };

  constructor(private readonly tab: BrowserTab) {
    const { browser } = tab;
    const cookie = browser.header();
    const isLost = !browser.isOnline;
    tab.opened(this);
    this.#carry("up", () => {
      if (this.readyState !== TabSocket.CONNECTING) return;
      if (isLost || !browser.isOnline) return this.drop(1006);
      const held = new HeldSocket(
        browser.server,
        cookie,
        (frame) => this.#carry("down", () => this.#receive(JSON.stringify(frame))),
        (code, reason) => {
          this.#leaveServer();
          this.#carry("down", () => this.#closed(code, reason));
        },
      );
      this.#held = held;
      browser.server.sockets.add(held);
      this.#carry("down", () => {
        if (this.readyState !== TabSocket.CONNECTING) return;
        this.readyState = TabSocket.OPEN;
        tab.task(() => this.onopen?.(new Event("open")));
      });
    });
  }

  send(frame: string) {
    if (this.readyState !== TabSocket.OPEN) return;
    this.#carry("up", () => this.#held?.take(JSON.parse(frame) as WalkFrame));
  }

  close() {
    if (this.readyState >= TabSocket.CLOSING) return;
    this.readyState = TabSocket.CLOSING;
    this.#carry("up", () => {
      this.#leaveServer();
      this.#carry("down", () => this.#closed(1005, ""));
    });
  }

  /** Ends without either side having asked for it. */
  drop(code: number) {
    this.#leaveServer();
    this.#closed(code, "");
  }

  #receive(data: string) {
    if (this.readyState === TabSocket.OPEN) this.tab.task(() => this.onmessage?.({ data }));
  }

  #closed(code: number, reason: string) {
    if (this.readyState === TabSocket.CLOSED) return;
    this.readyState = TabSocket.CLOSED;
    this.tab.ended(this);
    this.tab.task(() => this.onclose?.({ code, reason }));
  }

  #leaveServer() {
    if (!this.#held) return;
    this.#held.close();
    this.tab.browser.server.sockets.delete(this.#held);
    this.#held = null;
  }

  #carry(way: "up" | "down", arrive: () => void) {
    const { browser } = this.tab;
    const at = Math.max(this.#lastAt[way], browser.clock.now + browser.lag());
    this.#lastAt[way] = at;
    browser.travels(at - browser.clock.now, arrive);
  }
}
