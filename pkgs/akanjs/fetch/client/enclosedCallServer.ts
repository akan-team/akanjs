import { enclosedCallContract } from "../../common/enclosedCall";

const storageKeyOf = (origin: string) => `akan:enclosed-calls:${origin}`;
const isRead = ({ method = "GET" }: RequestInit) => method === "GET";
//? What a server that takes no enclosed call answers one, before it runs anything.
const notTaken: ReadonlySet<number> = new Set([401, 403, 404, 405, 415]);

export class EnclosedCallServer {
  //? WebKit never resends a POST lost on a kept connection that a balancer has closed, often after 60 s of silence.
  static readonly #quietMs = 45_000;
  static readonly #apartLimit = 200;
  readonly #origin: string;
  readonly #base: string;
  #isTaking: boolean;
  #answeredAt: number | null = null;
  //? In a row: a firewall before the server may turn these calls away while the server says it takes them.
  #misses = 0;
  readonly #apart = new Set<string>();

  constructor(origin: string, base: string) {
    this.#origin = origin;
    this.#base = base;
    this.#isTaking = EnclosedCallServer.storedBase(origin) === base;
  }

  static storedBase(origin: string): string | null {
    try {
      return globalThis.localStorage.getItem(storageKeyOf(origin));
    } catch {
      return null;
    }
  }

  async send(url: string, init: RequestInit): Promise<Response> {
    const text = this.#mayEnclose(url, init) ? EnclosedCallServer.#textOf(init) : null;
    const answer = text === null ? null : await this.#sendEnclosed(url, init, text);
    if (answer) return answer;
    const plain = await fetch(url, init);
    if (text !== null) this.#misses += 1;
    this.#hear(plain);
    return plain;
  }

  #mayEnclose(url: string, init: RequestInit): boolean {
    const missLimit = this.#answeredAt === null ? 2 : 10;
    //? A browser carries 64 KB of `keepalive` bodies at most, which `keepBody` counts by the body alone.
    if (!this.#isTaking || this.#misses >= missLimit || init.keepalive) return false;
    if (isRead(init)) return !this.#apart.has(url);
    return this.#answeredAt !== null && Date.now() - this.#answeredAt < EnclosedCallServer.#quietMs;
  }

  static #textOf({ method = "GET", headers = {}, body }: RequestInit): string | null {
    if (body && typeof body !== "string") return null;
    const call = { method, headers: headers as Record<string, string>, body: body ?? "" };
    if (!enclosedCallContract.carries(call)) return null;
    const text = enclosedCallContract.seal(call);
    return new Blob([text]).size > enclosedCallContract.maxBytes ? null : text;
  }

  /** `null` where the call has to go by itself: it ran nothing, or it is a read. */
  async #sendEnclosed(url: string, init: RequestInit, body: string): Promise<Response | null> {
    const { signal } = init;
    let answer: Response;
    try {
      answer = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": enclosedCallContract.type },
        body,
        signal,
        //? A redirect is followed with the caller's own headers, which only a call by itself has.
        redirect: isRead(init) ? "manual" : "follow",
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      if (isRead(init)) return null;
      //? It may have run, so it is not sent twice; the next write goes by itself.
      this.#answeredAt = null;
      throw error;
    }
    const word = answer.headers.get(enclosedCallContract.header);
    if (word === enclosedCallContract.words.apart || answer.type === "opaqueredirect") this.#setApart(url);
    if (word) {
      this.#misses = 0;
      this.#answeredAt = Date.now();
      return answer;
    }
    const isRefused = isRead(init) ? answer.status !== 429 && answer.status < 500 : notTaken.has(answer.status);
    if (!isRefused) return answer;
    void answer.body?.cancel();
    return null;
  }

  #setApart(url: string) {
    if (this.#apart.size >= EnclosedCallServer.#apartLimit) this.#apart.clear();
    this.#apart.add(url);
  }

  #hear(plain: Response) {
    const word = plain.headers.get(enclosedCallContract.header);
    if (word === enclosedCallContract.words.soon || (!word && plain.status >= 500)) return;
    if (this.#isTaking === !!word) return;
    this.#isTaking = !!word;
    try {
      if (word) globalThis.localStorage.setItem(storageKeyOf(this.#origin), this.#base);
      else globalThis.localStorage.removeItem(storageKeyOf(this.#origin));
    } catch {
      //? A WebView with storage off: the next start hears it again.
    }
  }
}
