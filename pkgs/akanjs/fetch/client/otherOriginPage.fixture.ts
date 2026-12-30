import { enclosedCallContract } from "../../common/enclosedCall";

type Page = "window" | "location" | "localStorage" | "fetch";

const simpleHeaders = new Set(["accept", "accept-language", "content-language"]);
const simpleTypes = ["text/plain", "multipart/form-data", "application/x-www-form-urlencoded"];
const readableHeaders = ["cache-control", "content-language", "content-length", "content-type", "expires"];

/**
 * This process as a page of `origin` whose server is on another: `fetch` asks a preflight where a browser would and
 * keeps it per URL, sends the page's `Origin`, and gives an answer only as far as its server lets that origin read it.
 */
export class OtherOriginPage implements Disposable {
  /** Everything that went out, as `OPTIONS /api/room/1`; an enclosed call as `enclosed GET /api/room/1`. */
  readonly sent: string[] = [];
  readonly stored: Record<string, string> = {};
  readonly #origin: string;
  readonly #send: typeof fetch;
  readonly #server?: string;
  readonly #allowed = new Set<string>();
  readonly #before = new Map<Page, PropertyDescriptor | undefined>();

  /** With `server`, what this process sends anywhere else is not the page's: a gateway of the test asks its replica. */
  constructor(origin: string, { send = globalThis.fetch, server }: { send?: typeof fetch; server?: string } = {}) {
    this.#origin = origin;
    this.#send = send;
    this.#server = server;
    const localStorage = {
      getItem: (key: string) => this.stored[key] ?? null,
      setItem: (key: string, value: string) => void (this.stored[key] = value),
      removeItem: (key: string) => void delete this.stored[key],
    };
    const page = {
      window: { addEventListener: () => undefined, removeEventListener: () => undefined },
      location: { origin, href: `${origin}/` },
      localStorage,
      fetch: this.#fetch,
    };
    for (const [name, value] of Object.entries(page) as [Page, unknown][]) {
      this.#before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    }
    this.start();
  }

  /** As the app closed and opened again: what is stored stays, and nothing else. */
  start() {
    Reflect.deleteProperty(globalThis, "__AKAN_ENCLOSED_CALLS__");
  }

  /** What went out since this was last asked. */
  take() {
    return this.sent.splice(0);
  }

  [Symbol.dispose]() {
    this.start();
    for (const [name, before] of this.#before)
      if (before) Object.defineProperty(globalThis, name, before);
      else Reflect.deleteProperty(globalThis, name);
  }

  readonly #fetch = (async (input: string, init: RequestInit = {}) => {
    if (this.#server && !String(input).startsWith(`${this.#server}/`)) return await this.#send(input, init);
    const { origin, pathname, search } = new URL(input);
    const { method = "GET", redirect, ...rest } = init;
    const headers = new Headers(init.headers);
    const isEnclosed = enclosedCallContract.isType(headers.get("content-type"));
    const call = isEnclosed ? enclosedCallContract.open(String(init.body)) : null;
    this.sent.push(`${call ? `enclosed ${call.method}` : method} ${pathname}${search}`);
    if (origin === this.#origin) return await this.#send(input, init);
    const asked = [...headers].filter((header) => !OtherOriginPage.#isSimple(header)).map(([name]) => name);
    if (asked.length || !["GET", "HEAD", "POST"].includes(method)) await this.#preflight(input, method, asked);
    headers.set("origin", this.#origin);
    const answer = await this.#send(input, { ...rest, method, headers, redirect: "manual" });
    if (answer.status >= 300 && answer.status < 400 && redirect === "manual")
      return Object.defineProperty(Response.error(), "type", { value: "opaqueredirect" });
    const next = OtherOriginPage.#nextOf(input, init, answer);
    if (next) return await this.#fetch(...next);
    if (answer.headers.get("access-control-allow-origin") !== this.#origin) throw new TypeError("Failed to fetch");
    const exposed = (answer.headers.get("access-control-expose-headers") ?? "").toLowerCase().split(/,\s*/);
    for (const name of [...answer.headers.keys()])
      if (![...exposed, ...readableHeaders].includes(name)) answer.headers.delete(name);
    return answer;
  }) as unknown as typeof fetch;

  async #preflight(url: string, method: string, headers: string[]) {
    const key = `${method} ${url} ${headers.join()}`;
    if (this.#allowed.has(key)) return;
    const { pathname, search } = new URL(url);
    this.sent.splice(-1, 0, `OPTIONS ${pathname}${search}`);
    const answer = await this.#send(url, {
      method: "OPTIONS",
      headers: {
        origin: this.#origin,
        "access-control-request-method": method,
        "access-control-request-headers": headers.join(),
      },
    });
    const granted = (answer.headers.get("access-control-allow-headers") ?? "").toLowerCase().split(/,\s*/);
    const isAllowed =
      answer.ok &&
      answer.headers.get("access-control-allow-origin") === this.#origin &&
      headers.every((name) => granted.includes(name));
    if (!isAllowed) throw new TypeError("Failed to fetch");
    this.#allowed.add(key);
  }

  /** Where an answer moves the page and what it sends there: a browser turns a `POST` into a `GET` but for 307 and 308. */
  static #nextOf(from: string, init: RequestInit, { status, headers }: Response): [string, RequestInit] | null {
    const location = headers.get("location");
    if (!location || status < 300 || status >= 400) return null;
    const to = new URL(location, from).href;
    if (status === 307 || status === 308 || !init.body) return [to, init];
    const kept = new Headers(init.headers);
    kept.delete("content-type");
    return [to, { ...init, method: "GET", body: undefined, headers: Object.fromEntries(kept) }];
  }

  static #isSimple([name, value]: [string, string]): boolean {
    if (name === "content-type") return simpleTypes.some((type) => value.toLowerCase().startsWith(type));
    return simpleHeaders.has(name);
  }
}
