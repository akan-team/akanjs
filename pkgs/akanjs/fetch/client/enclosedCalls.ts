import { EnclosedCallServer } from "./enclosedCallServer";
import { MovedCall, type SentCall } from "./movedCall";

//? Spelled out in `PageCall` too, which every page holds, as this file is loaded late.
const pageKey = "akan:enclosed-calls";

export class EnclosedCalls {
  readonly #servers = new Map<string, EnclosedCallServer | null>();

  //? On `globalThis`: a page's first script is a bundle apart from the app's, and what it holds needs no late file.
  static ofPage(): EnclosedCalls {
    const scope = globalThis as { [pageKey]?: EnclosedCalls };
    scope[pageKey] ??= new EnclosedCalls();
    return scope[pageKey];
  }

  /** `base` is where the server's API begins; without it, what an earlier start of the page kept of that server. */
  async send(url: string, init: RequestInit, base?: string): Promise<Response> {
    let call: SentCall = { url, init };
    for (let moves = 0; moves < MovedCall.limit; moves += 1) {
      const server = this.#serverOf(call.url, base);
      if (!server) return await fetch(call.url, call.init);
      const { answer, next } = await server.send(call);
      if (!next) return answer;
      call = next;
    }
    //? A browser counts the moves of a call by itself, and ends it.
    return await fetch(call.url, call.init);
  }

  /** What a call that went by itself was answered. */
  hear(url: string, answer: Response, base: string) {
    this.#serverOf(url, base)?.hear(answer);
  }

  #serverOf(url: string, named?: string): EnclosedCallServer | null {
    const base = named?.replace(/\/$/, "") ?? EnclosedCalls.#storedBaseOf(url);
    if (!base || !url.startsWith(`${base}/`)) return null;
    const known = this.#servers.get(base);
    if (known !== undefined) return known;
    const origin = EnclosedCalls.#originOf(base);
    const server = origin && origin !== location.origin ? new EnclosedCallServer(origin, base) : null;
    this.#servers.set(base, server);
    return server;
  }

  static #storedBaseOf(url: string): string | null {
    const origin = EnclosedCalls.#originOf(url);
    return origin && EnclosedCallServer.storedBase(origin);
  }

  static #originOf(url: string): string | null {
    try {
      return new URL(url, location.href).origin;
    } catch {
      return null;
    }
  }
}
