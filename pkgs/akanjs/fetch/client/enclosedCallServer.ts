import { enclosedCallContract } from "../../common/enclosedCall";
import { MovedCall, type SentCall } from "./movedCall";

const storageKeyOf = (origin: string) => `akan:enclosed-calls:${origin}`;
const apartKeyOf = (origin: string) => `akan:reads-apart:${origin}`;
const isRead = ({ method = "GET" }: RequestInit) => method === "GET";
//? What stands before a server, or a server without this address, answers an enclosed call: none of it ran.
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
  #apart: Set<string> | null = null;

  constructor(origin: string, base: string) {
    this.#origin = origin;
    this.#base = base;
    this.#isTaking = EnclosedCallServer.storedBase(origin) === base;
  }

  static storedBase(origin: string): string | null {
    return EnclosedCallServer.#stored(storageKeyOf(origin));
  }

  /** What a call was answered, and the call to make next where the server moved it. */
  async send(call: SentCall): Promise<{ answer: Response; next: SentCall | null }> {
    const { url, init } = call;
    const text = this.#mayEnclose(url, init) ? EnclosedCallServer.#textOf(init) : null;
    const enclosed = text === null ? null : await this.#sendEnclosed(url, init, text);
    if (enclosed) return { answer: enclosed, next: MovedCall.after(call, enclosed) };
    const answer = await fetch(url, init);
    if (text !== null) this.#misses += 1;
    this.#hear(answer);
    //? Security: an endpoint may hand on another server's answer, and with it a word that names where to go.
    return { answer, next: null };
  }

  #mayEnclose(url: string, init: RequestInit): boolean {
    const missLimit = this.#answeredAt === null ? 2 : 10;
    //? A browser carries 64 KB of `keepalive` bodies at most, which `keepBody` counts by the body alone.
    if (!this.#isTaking || this.#misses >= missLimit || init.keepalive) return false;
    if (isRead(init)) return !this.#readsApart().has(this.#addressOf(url));
    return this.#answeredAt !== null && Date.now() - this.#answeredAt < EnclosedCallServer.#quietMs;
  }

  static #textOf({ method = "GET", headers = {}, body }: RequestInit): string | null {
    if (body && typeof body !== "string") return null;
    const named = headers as Record<string, string>;
    if (!enclosedCallContract.carries(method, named)) return null;
    const text = enclosedCallContract.seal({ headers: named, body: body ?? "" });
    return new Blob([text]).size > enclosedCallContract.maxBytes ? null : text;
  }

  /** `null` where the call has to go by itself: it ran nothing, or it is a read. */
  async #sendEnclosed(url: string, init: RequestInit, body: string): Promise<Response | null> {
    const { method = "GET", signal } = init;
    let answer: Response;
    try {
      answer = await fetch(enclosedCallContract.addressOf(this.#base, method, url), {
        method: "POST",
        headers: { "Content-Type": enclosedCallContract.type },
        body,
        signal,
        //? Security: followed, a 307 or a 308 of what stands before the server would hand another host the token.
        redirect: "manual",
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
    if (!isRead(init)) this.#answeredAt = null;
    //? A server that takes these calls tells a redirect of its own in words, so this one was sent before it ran any.
    const isRefused =
      answer.type === "opaqueredirect" ||
      (isRead(init) ? answer.status !== 429 && answer.status < 500 : notTaken.has(answer.status));
    if (!isRefused) return answer;
    void answer.body?.cancel();
    return null;
  }

  #addressOf(url: string): string {
    return url.slice(this.#base.length).split("?", 1)[0] ?? "";
  }

  #readsApart(): Set<string> {
    if (this.#apart) return this.#apart;
    let kept: unknown = null;
    try {
      kept = JSON.parse(EnclosedCallServer.#stored(apartKeyOf(this.#origin)) ?? "[]");
    } catch {
      // Not this app's writing: the reads are heard of anew.
    }
    this.#apart = new Set(Array.isArray(kept) ? kept.filter((address) => typeof address === "string") : []);
    return this.#apart;
  }

  //? Kept for the next start, whose first read of such an answer would else come twice, once past the cache.
  #setApart(url: string) {
    const apart = this.#readsApart();
    const address = this.#addressOf(url);
    if (apart.has(address)) return;
    apart.add(address);
    const [oldest = ""] = apart;
    if (apart.size > EnclosedCallServer.#apartLimit) apart.delete(oldest);
    EnclosedCallServer.#store(apartKeyOf(this.#origin), JSON.stringify([...apart]));
  }

  #hear(plain: Response) {
    const { header, words } = enclosedCallContract;
    const word = plain.headers.get(header);
    if (word === words.soon || (!word && plain.status >= 500)) return;
    const isTaking = word === words.taken;
    if (this.#isTaking === isTaking) return;
    this.#isTaking = isTaking;
    EnclosedCallServer.#store(storageKeyOf(this.#origin), isTaking ? this.#base : null);
  }

  static #stored(key: string): string | null {
    try {
      return globalThis.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  static #store(key: string, value: string | null) {
    try {
      if (value === null) globalThis.localStorage.removeItem(key);
      else globalThis.localStorage.setItem(key, value);
    } catch {
      //? A WebView with storage off, or a full one: the next start hears it again.
    }
  }
}
