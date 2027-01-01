import type { EnclosedCalls } from "./enclosedCalls";

type Hears = (calls: EnclosedCalls) => void;

//? Spelled out, as the header is: a module that the late file shares with a page's own files splits those.
const key = "akan:enclosed-calls";
//? A browser asks anew at each `import()` for a file that a deploy took away.
const againMs = 300_000;

//* What only a page of another origin than its server needs is loaded late, and no call waits for it.
export class PageCall {
  /** Set while the file is on its way or not to be had, to tell it what the last call was answered. */
  static #hears: Hears | null = null;

  /** As a page starts, which may know from its last start that the server takes enclosed calls. */
  static begin(base: string) {
    //? As in `sendCall`: left out of a browser's bundle.
    if (typeof window === "undefined" && !process.browser) return;
    try {
      const server = PageCall.#serverOf(base);
      if (server && localStorage.getItem(`${key}:${server}`)) PageCall.#ask(() => undefined);
    } catch {
      //? A WebView with storage off.
    }
  }

  static async send(url: string, init: RequestInit, base: string): Promise<Response> {
    //? It may be a closing page's last call, and `keepBody` counts its body alone toward the 64 KB a browser carries.
    if (init.keepalive || !PageCall.#serverOf(base)) return await fetch(url, init);
    const calls = PageCall.#calls();
    if (calls) return await calls.send(url, init, base);
    const answer = await fetch(url, init);
    const hears: Hears = (late) => late.hear(url, answer, base);
    if (PageCall.#hears) PageCall.#hears = hears;
    else if (!answer.redirected && answer.headers.get("x-akan-enclosed-calls") === "taken") PageCall.#ask(hears);
    return answer;
  }

  /**
   * Whether a call may carry a header that the page's others do not. What stands before a server of another origin may
   * answer a browser's preflight from a list; one that takes enclosed calls answers it by itself, and grants any.
   */
  static takesAnyHeader(base: string): boolean {
    const server = PageCall.#serverOf(base);
    if (!server) return true;
    try {
      return !!localStorage.getItem(`${key}:${server}`);
    } catch {
      return false;
    }
  }

  static #calls(): EnclosedCalls | undefined {
    return (globalThis as { [key]?: EnclosedCalls })[key];
  }

  static #ask(hears: Hears) {
    if (PageCall.#hears || PageCall.#calls()) return;
    PageCall.#hears = hears;
    const end = () => (PageCall.#hears = null);
    import("./enclosedCalls").then(
      ({ EnclosedCalls }) => {
        PageCall.#hears?.(EnclosedCalls.ofPage());
        end();
      },
      () => setTimeout(end, againMs),
    );
  }

  /** The origin of a server that is not this page's own. */
  static #serverOf(base: string): string | false {
    try {
      const { href, origin } = location;
      const server = new URL(base, href).origin;
      return server !== origin && server;
    } catch {
      return false;
    }
  }
}
