import { EnclosedCallServer } from "./enclosedCallServer";

const serversKey = "__AKAN_ENCLOSED_CALLS__";

export class EnclosedCalls {
  //? On `globalThis`: a page's first script is a bundle apart from the app's.
  static #servers(): Map<string, EnclosedCallServer | null> {
    const scope = globalThis as { [serversKey]?: Map<string, EnclosedCallServer | null> };
    scope[serversKey] ??= new Map();
    return scope[serversKey];
  }

  /** `base` is where the server's API begins; without it, what an earlier start of the page kept of that server. */
  static async send(url: string, init: RequestInit, base?: string): Promise<Response> {
    const server = EnclosedCalls.#serverOf(url, base);
    return await (server ? server.send(url, init) : fetch(url, init));
  }

  static #serverOf(url: string, named?: string): EnclosedCallServer | null {
    if (typeof window === "undefined" || typeof location === "undefined") return null;
    const base = named?.replace(/\/$/, "") ?? EnclosedCalls.#storedBaseOf(url);
    if (!base || !url.startsWith(`${base}/`)) return null;
    const servers = EnclosedCalls.#servers();
    const known = servers.get(base);
    if (known !== undefined) return known;
    const origin = EnclosedCalls.#originOf(base);
    const server = origin && origin !== location.origin ? new EnclosedCallServer(origin, base) : null;
    servers.set(base, server);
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
