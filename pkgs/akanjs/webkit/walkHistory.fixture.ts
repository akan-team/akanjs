interface BrowserEntry {
  href: string;
  state: unknown;
}

/** How long a browser takes from `history.back()` until its pop lands. */
export const traversalMs = 4;

/**
 * The browser's own history. The test DOM's lands a back within the call and forgets the entries ahead at a
 * `replaceState`; a browser lands it a task or more later and keeps them.
 */
export class WalkHistory {
  entries: BrowserEntry[] = [];
  at = 0;
  lagMs = traversalMs;
  #tab = 0;
  readonly #own = ["pushState", "replaceState", "back", "forward", "go", "state", "length"] as const;

  constructor() {
    const write = (state: unknown, href: string | undefined): BrowserEntry => ({
      href: href ?? this.entries[this.at].href,
      state: structuredClone(state),
    });
    Object.defineProperties(window.history, {
      pushState: {
        configurable: true,
        value: (state: unknown, _: string, href?: string) => {
          this.entries = [...this.entries.slice(0, this.at + 1), write(state, href)];
          this.#show(this.at + 1);
        },
      },
      replaceState: {
        configurable: true,
        value: (state: unknown, _: string, href?: string) => {
          this.entries = this.entries.with(this.at, write(state, href));
          this.#show(this.at);
        },
      },
      back: { configurable: true, value: () => this.#go(-1) },
      forward: { configurable: true, value: () => this.#go(1) },
      go: { configurable: true, value: (steps: number) => this.#go(steps) },
      state: { configurable: true, get: () => this.state },
      length: { configurable: true, get: () => this.entries.length },
    });
  }

  get state() {
    return this.entries[this.at]?.state ?? null;
  }

  /** A tab opened on `href`, over entries the app has no stack of, as after a reload. */
  open(href: string, before: string[] = []) {
    this.entries = [...before, href].map((entry) => ({ href: entry, state: null }));
    this.at = before.length;
    this.#tab += 1;
  }

  restore() {
    for (const name of this.#own) Reflect.deleteProperty(window.history, name);
  }

  #show(at: number) {
    this.at = at;
    const { happyDOM } = window as unknown as { happyDOM: { setURL: (url: string) => void } };
    happyDOM.setURL(new URL(this.entries[at].href, window.location.origin).href);
  }

  #go(steps: number) {
    const tab = this.#tab;
    setTimeout(() => {
      const to = this.at + steps;
      if (tab !== this.#tab || !this.entries[to]) return;
      this.#show(to);
      window.dispatchEvent(new PopStateEvent("popstate", { state: this.state }));
    }, this.lagMs);
  }
}
