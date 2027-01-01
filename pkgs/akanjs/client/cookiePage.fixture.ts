import { getEnv } from "akanjs/base";
import { SessionCookie } from "akanjs/fetch";
import { MemoryStorage } from "../store/store.fixture";
import { storedAuthTokenKeyOf } from "./storageKeys";

/** The globals of a page whose session cookies the server set, or took back where `jwt` is empty: scripts read the claims, a handshake carries both. */
export class CookiePage {
  static readonly #names = [
    ...(["window", "location", "localStorage", "sessionStorage"] as const),
    ...(["document", "WebSocket"] as const),
  ] as const;
  readonly #before = CookiePage.#names.map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  handshakes = 0;
  /** Scripts read the claims twice, as beside a copy under a parent domain. */
  isCopied = false;
  /** The cookies that scripts wrote themselves. */
  readonly #written = new Map<string, string>();
  readonly #window = Object.assign(new EventTarget(), {
    location: new URL("https://localhost/"),
    localStorage: new MemoryStorage(),
    sessionStorage: new MemoryStorage(),
  });
  constructor(public jwt: string) {
    const shaken = () => {
      this.handshakes += 1;
    };
    const setCookies = () => (this.jwt ? SessionCookie.issue(this.jwt) : SessionCookie.expire());
    const cookies = () => setCookies().map((cookie) => cookie.split(";", 1)[0]);
    const readable = () =>
      [
        cookies()[1],
        ...(this.isCopied ? [cookies()[1]] : []),
        ...Array.from(this.#written, (pair) => pair.join("=")),
      ].join("; ");
    const write = (line: string) => {
      const [pair = ""] = line.split(";", 1);
      const name = pair.slice(0, pair.indexOf("="));
      if (name.startsWith("akan.")) this.#written.set(name, pair.slice(name.length + 1));
    };
    const values = {
      window: this.#window,
      location: this.#window.location,
      localStorage: this.#window.localStorage,
      sessionStorage: this.#window.sessionStorage,
      document: Object.defineProperty(new EventTarget(), "cookie", { get: readable, set: write }),
      WebSocket: class extends WebSocket {
        constructor(url: string) {
          super(url, { headers: { cookie: cookies().join("; ") } } as never);
          shaken();
        }
      },
    };
    for (const name of CookiePage.#names)
      Object.defineProperty(globalThis, name, { value: values[name], configurable: true, writable: true });
  }
  /** Runs `act` as a tab with a session storage of its own. */
  async inAnotherTab(act: () => Promise<void>) {
    const { sessionStorage } = this.#window;
    this.#keepSession(new MemoryStorage());
    try {
      await act();
    } finally {
      this.#keepSession(sessionStorage);
    }
  }
  #keepSession(sessionStorage: MemoryStorage) {
    this.#window.sessionStorage = sessionStorage;
    Object.defineProperty(globalThis, "sessionStorage", { value: sessionStorage, configurable: true, writable: true });
  }
  renewInAnotherTab(jwt: string) {
    this.jwt = jwt;
    this.hearAnotherTab();
  }
  hearAnotherTab(told: "account" | "found" = "account", newValue = "1") {
    const key = `akan:${told}:${storedAuthTokenKeyOf(getEnv().appName)}`;
    this.#window.dispatchEvent(Object.assign(new Event("storage"), { key, newValue }));
  }
  leave() {
    for (const [name, descriptor] of this.#before)
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
  }
}
