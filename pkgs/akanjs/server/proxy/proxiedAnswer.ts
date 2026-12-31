import { HttpPeer } from "../../signal/httpPeer";

/** The headers web proxies that let a request through put on its answer. */
export class ProxiedAnswer {
  static readonly #sharedByNone = /(?:^|,)\s*(?:private|no-store)\s*(?:,|$)/i;
  static readonly #announced = new WeakMap<Request, Headers>();
  static readonly #added = new Set(["set-cookie", "vary"]);
  //? They describe the bytes of a body no proxy has seen: another value breaks the answer for every client.
  static readonly #ofTheBody = new Set(["content-encoding", "content-length", "transfer-encoding"]);

  static merge(headers: Headers, later: Headers): Headers {
    for (const [name, value] of later) {
      if (ProxiedAnswer.#added.has(name)) headers.append(name, value);
      else if (!ProxiedAnswer.#ofTheBody.has(name)) headers.set(name, value);
    }
    return headers;
  }

  /** Known before the answer to `req` is made, so that a page can be drawn for the caches that may keep it. */
  static announce(req: Request, headers: Headers) {
    ProxiedAnswer.#announced.set(HttpPeer.sourceOf(req), headers);
  }

  /** Whether no shared cache may keep the answer to `req`, which has `cacheControl` as it is made. */
  static isPrivate(req: Request, cacheControl: string | null): boolean {
    const sent = ProxiedAnswer.#announced.get(HttpPeer.sourceOf(req))?.get("cache-control") ?? cacheControl;
    return ProxiedAnswer.#sharedByNone.test(sent ?? "");
  }

  static withHeaders(response: Response, headers: Headers): Response {
    return ProxiedAnswer.#write(response, (target) => {
      ProxiedAnswer.merge(target, headers);
      if (headers.has("set-cookie") && !headers.has("cache-control")) ProxiedAnswer.#keepPrivate(target);
    });
  }

  /** For an answer a later proxy made itself, whose own headers win. */
  static withMissing(response: Response, headers: Headers): Response {
    return ProxiedAnswer.#write(response, (target) => {
      const missing = new Headers(headers);
      for (const name of response.headers.keys()) if (!ProxiedAnswer.#added.has(name)) missing.delete(name);
      ProxiedAnswer.merge(target, missing);
      if (headers.has("set-cookie") && !missing.has("cache-control")) ProxiedAnswer.#keepPrivate(target);
    });
  }

  //? Security: a shared cache that keeps the answer hands one visitor's cookie to every other.
  static #keepPrivate(headers: Headers) {
    if (!ProxiedAnswer.#sharedByNone.test(headers.get("cache-control") ?? ""))
      headers.set("cache-control", "private, no-store");
  }

  static #write(response: Response, write: (headers: Headers) => void): Response {
    try {
      write(response.headers);
      return response;
    } catch {
      // A redirect's and a fetched Response's headers are immutable; the copy streams the same body.
      const copy = new Response(response.body, response);
      write(copy.headers);
      return copy;
    }
  }
}
