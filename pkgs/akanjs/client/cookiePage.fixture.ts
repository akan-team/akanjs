import { getEnv } from "akanjs/base";
import { SessionCookie } from "akanjs/fetch";
import { MemoryStorage } from "../store/store.fixture";
import { storedAuthTokenKeyOf } from "./storageKeys";

/** The globals of a page whose session cookies the server set: scripts read the claims, a handshake carries both. */
export class CookiePage {
  static readonly #names = ["window", "location", "localStorage", "document", "WebSocket"] as const;
  readonly #before = CookiePage.#names.map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  handshakes = 0;
  readonly #window = Object.assign(new EventTarget(), { location: new URL("https://localhost/") });
  constructor(public jwt: string) {
    const shaken = () => {
      this.handshakes += 1;
    };
    const cookies = () => SessionCookie.issue(this.jwt).map((cookie) => cookie.split(";", 1)[0]);
    const values = {
      window: this.#window,
      location: this.#window.location,
      localStorage: new MemoryStorage(),
      document: Object.defineProperty(new EventTarget(), "cookie", { get: () => cookies()[1], set: () => undefined }),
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
  renewInAnotherTab(jwt: string) {
    this.jwt = jwt;
    this.hearAnotherTab();
  }
  hearAnotherTab() {
    const key = `akan:account:${storedAuthTokenKeyOf(getEnv().appName)}`;
    this.#window.dispatchEvent(Object.assign(new Event("storage"), { key, newValue: "1" }));
  }
  leave() {
    for (const [name, descriptor] of this.#before)
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
  }
}
