import { getEnv } from "akanjs/base";
import { SessionCookie } from "akanjs/fetch";
import { serve, ServiceModel } from "akanjs/service";
import { storedAuthTokenKeyOf } from "../client/storageKeys";
import { endpoint } from "../signal/endpoint";
import type { Guard, GuardScope } from "../signal/guard";
import { internal } from "../signal/internal";
import { serverSignal } from "../signal/serverSignal";
import type { SignalContext } from "../signal/signalContext";
import { ServiceSignal } from "../signal/signalRegistry";
import { MemoryStorage } from "../store/store.fixture";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";
import { AppWsData } from "./routing/appWsData";

class SignedIn implements Guard {
  static name = "SignedIn";
  static scope: GuardScope = "account";
  canPass(context: SignalContext) {
    if (context.args[0] === "public") return true;
    return (AppWsData.of(context.getWebSocketContext().ws).credentialExpiresAt() ?? 0) > Date.now();
  }
}

class NewsService extends serve("news" as const, () => ({})) {}
const newsService = ServiceModel.from(NewsService);
class NewsEndpoint extends endpoint(newsService, ({ pubsub }) => ({
  newsOf: pubsub(String, { guards: [SignedIn] }).room("topic", String),
})) {}
class NewsInternal extends internal(newsService, () => ({})) {}
class NewsSignal extends serverSignal(NewsEndpoint, NewsInternal) {}

export const newsSignal = new ServiceSignal(NewsInternal, NewsEndpoint, NewsSignal);

export const createNewsLib = () =>
  new AkanLib("sessionRooms", {
    databases: [],
    services: [{ service: newsService, signal: newsSignal }],
    scalars: [],
    option: new AkanOption(),
  });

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
    const key = `akan:account:${storedAuthTokenKeyOf(getEnv().appName)}`;
    this.#window.dispatchEvent(Object.assign(new Event("storage"), { key, newValue: "1" }));
  }
  leave() {
    for (const [name, descriptor] of this.#before)
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
  }
}
