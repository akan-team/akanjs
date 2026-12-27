interface TabEntry {
  href: string;
  state: unknown;
}

/**
 * A tab's history as a browser keeps it. The test DOM's lands a Back within the call and forgets the entries ahead at a
 * `replaceState`; a browser lands it a task or more later and keeps them.
 */
export class TabHistory {
  static readonly landingMs = 4;
  #entries: TabEntry[];
  #at = 0;

  constructor(href: string) {
    this.#entries = [{ href, state: null }];
    const write = (at: number, state: unknown, href?: string) => {
      const entry = { href: new URL(href ?? "", window.location.href).href, state: structuredClone(state) };
      this.#entries = [...this.#entries.slice(0, at), entry, ...this.#entries.slice(at + 1)];
      this.#show(at);
    };
    const pushState = (state: unknown, _: string, href?: string) => {
      this.#entries.length = this.#at + 1;
      write(this.#at + 1, state, href);
    };
    const replaceState = (state: unknown, _: string, href?: string) => write(this.#at, state, href);
    Object.defineProperties(window.history, {
      pushState: { configurable: true, value: pushState },
      replaceState: { configurable: true, value: replaceState },
      back: { configurable: true, value: () => this.#go(-1) },
      forward: { configurable: true, value: () => this.#go(1) },
      go: { configurable: true, value: (steps: number) => this.#go(steps) },
      state: { configurable: true, get: () => this.#entries[this.#at].state },
      length: { configurable: true, get: () => this.#entries.length },
    });
    this.#show(0);
  }

  /** Gives the window the test DOM's history again. */
  restore() {
    for (const name of ["pushState", "replaceState", "back", "forward", "go", "state", "length"])
      Reflect.deleteProperty(window.history, name);
  }

  #show(at: number) {
    this.#at = at;
    (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(this.#entries[at].href);
  }

  #go(steps: number) {
    setTimeout(() => {
      const to = this.#at + steps;
      if (!(to in this.#entries)) return;
      this.#show(to);
      window.dispatchEvent(new PopStateEvent("popstate", { state: this.#entries[to].state }));
    }, TabHistory.landingMs);
  }
}
