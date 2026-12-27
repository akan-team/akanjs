import { getMountPath } from "akanjs/base";

declare global {
  var __AKAN_CSR_LOCATION__: CsrLocation | undefined;
  // Set by the HTML an MCP host renders, before the bundle runs; `account` is the caller's claims, never its token.
  var __AKAN_EMBED__: { kind: "mcp-app"; origin?: string; account?: Record<string, unknown> | null } | undefined;
}

const popWaitMs = 1000;
//? Of two backs asked for at once Chrome sends two pops together; WebKit makes one back of them, and sends one.
const secondPopWaitMs = 100;

/** @internal The document's location and history, as the routers read and move them. */
export class CsrLocation {
  //? An MCP App view's document sits at its host's sandbox address, so it reads the screen it draws instead.
  #view: URL | null = null;
  #entry: { idx: number | undefined; href: string; from: string | undefined } | null = null;
  #onBack: ((idx: number) => void) | null = null;
  #onPop: ((event: PopStateEvent) => void) | null = null;
  #heardWindow: object | null = null;
  #waiting: (() => void)[] = [];
  #backAsked: { entry: object } | null = null;
  #landing: Promise<void> = Promise.resolve();
  #backSent: object | null = null;

  //? Chrome calls a window's own listeners in the order they were added, the capturing ones too. A shell's, which draws
  //? the page a pop landed on, is added after it imported this module, and the router's own long after that.
  constructor() {
    this.#listenToPop();
  }

  #listenToPop() {
    if (typeof window === "undefined" || this.#heardWindow === window || !window.addEventListener) return;
    this.#heardWindow = window;
    window.addEventListener("popstate", (event) => this.#onPop?.(event), true);
  }

  /** Reads `href`, a path on the app's origin, as this document's location from now on; a view never moves. */
  view(href: string) {
    this.#view = new URL(href, "http://view.invalid");
  }

  /** Path, search and hash, without the origin. */
  get href() {
    return `${this.pathname}${this.search}${this.hash}`;
  }

  /** The route path: under a host's mount (`getMountPath`) the address has the mount before it, which is not read. */
  get pathname() {
    return this.#view ? this.#view.pathname : CsrLocation.#unmounted(window.location.pathname);
  }

  /** The address the browser shows for `href`, a path on this app as a route writes it. */
  shown(href: string) {
    return href.startsWith("/") && !href.startsWith("//") ? `${getMountPath()}${href}` : href;
  }

  static #unmounted(href: string) {
    const mount = getMountPath();
    if (!mount || !href.startsWith(mount)) return href;
    const rest = href.slice(mount.length);
    if (!rest) return "/";
    return rest.startsWith("/") ? rest : /^[?#]/.test(rest) ? `/${rest}` : href;
  }

  get search() {
    return (this.#view ?? window.location).search;
  }

  get hash() {
    return (this.#view ?? window.location).hash;
  }

  get state(): unknown {
    return window.history.state;
  }

  /** `href` as a route reads it: an absolute URL on this document's origin loses the origin, anything else is kept. */
  strip(href: string) {
    const origin = window.location.origin;
    return origin !== "null" && href.startsWith(origin) ? CsrLocation.#unmounted(href.slice(origin.length)) : href;
  }

  /**
   * The entry on screen as of the last write or traversal, its index, and `from`, the address a push stacked it on
   * (none for an entry a document load or a fragment link made); during a `popstate` it is still the entry left,
   * which `state` no longer reads.
   */
  entry() {
    return this.#entry ?? this.observe();
  }

  observe() {
    const state = window.history?.state;
    const entry = { idx: CsrLocation.idxOf(state), href: this.href, from: CsrLocation.#fromOf(state) };
    this.#entry = entry;
    for (const run of this.#waiting.splice(0)) run();
    return entry;
  }

  /** The whole address of the page on screen, which the browser has left for a moment while the router undoes a pop. */
  get shownHref(): string {
    const shown = this.shown(this.entry().href);
    return this.#isAway() ? new URL(shown, window.location.origin).href : window.location.href;
  }

  /** Runs `run` with the browser on the entry of the page on screen: at once, or as soon as it is back there. */
  onceBack(run: () => void) {
    if (this.#isAway()) this.#waiting.push(run);
    else run();
  }

  #isAway(): boolean {
    //? The entry follows a pop only through the router, and before it listens a Back is nobody's to undo.
    if (!this.#onPop) return false;
    const [shown, landed] = [this.entry().idx, CsrLocation.idxOf(window.history.state)];
    return shown !== undefined && landed !== undefined && landed !== shown;
  }

  //? Every write is stamped, so a popstate can tell how many entries it moved and a refused one can be undone.
  push(state: unknown, href: string) {
    const stacked = CsrLocation.#indexed(state, (this.entry().idx ?? 0) + 1) as { __akanRouter?: object };
    const entry = { ...stacked, __akanRouter: { ...stacked.__akanRouter, from: this.href } };
    window.history.pushState(entry, "", this.shown(href));
    this.observe();
  }

  replace(state: unknown, href?: string) {
    const rewritten = this.entry();
    const indexed = CsrLocation.#rewritten(CsrLocation.#indexed(state, rewritten.idx ?? 0), window.history.state);
    if (href === undefined) window.history.replaceState(indexed, "");
    else window.history.replaceState(indexed, "", this.shown(href));
    const entry = this.observe();
    if (this.#backAsked?.entry === rewritten) this.#backAsked.entry = entry;
    if (this.#backSent === rewritten) this.#backSent = entry;
  }

  static idxOf(state: unknown) {
    const idx = (state as { __akanRouter?: { idx?: unknown } } | null)?.__akanRouter?.idx;
    return Number.isInteger(idx) ? (idx as number) : undefined;
  }

  static #fromOf(state: unknown) {
    const from = (state as { __akanRouter?: { from?: unknown } } | null)?.__akanRouter?.from;
    return typeof from === "string" ? from : undefined;
  }

  //? A replace hands over a state of its own, and the entry it rewrites still sits on the address it was pushed from.
  static #rewritten(state: unknown, live: unknown) {
    const from = CsrLocation.#fromOf(live);
    if (from === undefined || CsrLocation.#fromOf(state) !== undefined) return state;
    const record = (state ?? {}) as { __akanRouter?: object };
    return { ...record, __akanRouter: { ...record.__akanRouter, from } };
  }

  static #indexed(state: unknown, idx: number) {
    if (CsrLocation.idxOf(state) !== undefined) return state;
    const record = (state ?? {}) as { __akanRouter?: object };
    return { ...record, __akanRouter: { ...record.__akanRouter, idx } };
  }

  /** Hears each `back()` and `go()` as it moves, with the index of the entry it lands on; one listener, the router's. */
  onBack(listener: (idx: number) => void) {
    this.#onBack = listener;
  }

  /** Hears each popstate ahead of the shell, which `stopImmediatePropagation()` keeps it from; the router's too. */
  onPop(listener: (event: PopStateEvent) => void) {
    this.#onPop = listener;
    this.#listenToPop();
  }

  /** Moves to an entry of this document, as the app and not the visitor: no navigation guard is asked. */
  go(steps: number) {
    const { idx } = this.entry();
    if (idx !== undefined) this.#onBack?.(idx + steps);
    window.history.go(steps);
  }

  /** Holds the entry on screen as left until `moving`, a shell's back, settles; `back()` holds it until the pop lands. */
  leaving(moving: unknown) {
    const asked = { entry: this.entry() };
    this.#backAsked = asked;
    //? Asked for before the browser has made the last one, it leaves the page that one lands on.
    if (asked.entry === this.#backSent) void this.#landing.then(() => (asked.entry = this.entry()));
    const release = () => {
      if (this.#backAsked === asked) this.#backAsked = null;
    };
    void Promise.resolve(moving).then(release, release);
  }

  /** Whether a back has left the entry on screen and not landed yet. */
  isLeaving() {
    const entry = this.entry();
    return entry === this.#backAsked?.entry || entry === this.#backSent;
  }

  /** Settles once the back's pop has moved the address, or at once when no entry of this document is under it. */
  back(): Promise<void> {
    const entry = this.entry();
    if (entry.idx !== undefined) this.#onBack?.(entry.idx - 1);
    //? With no entry of this document under it a back may move nothing and send no pop, which would hold it for good.
    const pops = entry.idx !== undefined && entry.idx > 0;
    const isSecond = pops && entry === this.#backSent;
    if (pops) this.#backSent = entry;
    const landed = isSecond
      ? this.#landing.then(() => CsrLocation.#nextPop(secondPopWaitMs))
      : pops
        ? CsrLocation.#nextPop()
        : Promise.resolve();
    this.#landing = landed;
    window.history.back();
    return landed;
  }

  //? The address moves at the pop, a task or more after `history.back()`; a shell that swallows the back sends none.
  static #nextPop(waitMs = popWaitMs) {
    return new Promise<void>((resolve) => {
      const land = () => {
        clearTimeout(cap);
        resolve();
      };
      const cap = setTimeout(land, waitMs);
      window.addEventListener("popstate", land, { once: true });
    });
  }

  assign(href: string) {
    window.location.assign(this.shown(href));
  }

  /** `assign` without a history entry of its own. */
  relocate(href: string) {
    window.location.replace(this.shown(href));
  }

  reload() {
    window.location.reload();
  }
}

//? Interned: akan builds inline this module into several client bundles, and they must share one address.
globalThis.__AKAN_CSR_LOCATION__ ??= new CsrLocation();
/** @internal */
export const csrLocation: CsrLocation = globalThis.__AKAN_CSR_LOCATION__;
