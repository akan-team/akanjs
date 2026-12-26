import { RestRequestError } from "./restRequestError";

interface HomeRedirectOptions {
  /** An address on the server the request's own headers are for. */
  home: string;
  /** What goes on with a redirect to any other server; its credentials are taken out, as `fetch` does. */
  outside: Headers;
  /**
   * The names of those of the request's own headers that say whom it is made for. Given, the request that has left is
   * followed on, and has them once more where it comes to `home` again, or to another loopback name of its port.
   */
  returning?: readonly string[];
}

//* `fetch` follows a redirect to another server with every header but `authorization` and `cookie`. This one follows as
//* far as `home` with the request's own headers, and leaves it with `outside`. For a server alone: a browser hides where
//* a redirect leads.
export class HomeRedirects {
  static readonly #statuses = new Set([301, 302, 303, 307, 308]);
  static readonly #max = 20;
  static readonly #bodyHeaders = ["content-encoding", "content-language", "content-location", "content-type"] as const;
  static readonly #credentialHeaders = ["authorization", "cookie", "proxy-authorization"] as const;

  static async fetch(url: string, init: RequestInit, option: HomeRedirectOptions): Promise<Response> {
    const { home, outside, returning } = option;
    const own = new Headers(init.headers);
    let headers = own;
    let { method, body } = init;
    let target = url;
    for (let hop = 0; hop <= HomeRedirects.#max; hop += 1) {
      const response = await fetch(target, { ...init, method, body, headers, redirect: "manual" });
      const location = HomeRedirects.#statuses.has(response.status) ? response.headers.get("location") : null;
      if (!location) return response;
      await response.body?.cancel();
      const next = new URL(location, target);
      if (next.protocol !== "http:" && next.protocol !== "https:")
        throw new RestRequestError("requestFailed", "The answer redirects to an address that is not http or https");
      if (HomeRedirects.#dropsBody(response.status, method)) {
        method = "GET";
        body = undefined;
        for (const name of HomeRedirects.#bodyHeaders) for (const sent of [headers, outside]) sent.delete(name);
      }
      target = next.href;
      if (headers === own && HomeRedirects.isWithin(home, target)) continue;
      for (const name of HomeRedirects.#credentialHeaders) outside.delete(name);
      if (!returning) return await fetch(target, { ...init, method, body, headers: outside });
      headers = new Headers(outside);
      for (const name of HomeRedirects.#isBack(home, target) ? returning : []) {
        const value = own.get(name);
        if (value) headers.set(name, value);
      }
    }
    throw new RestRequestError("requestFailed", `The answer redirects more than ${HomeRedirects.#max} times`);
  }

  static #dropsBody(status: number, method: string | undefined) {
    if (status === 303) return method !== "GET" && method !== "HEAD";
    return method === "POST" && (status === 301 || status === 302);
  }

  //? The same host over https is the server of an `http` base too: an API that moves its callers up keeps their key.
  static isWithin(home: string, url: string) {
    if (!/^https?:/i.test(url)) return true;
    const from = HomeRedirects.#parse(home);
    const to = HomeRedirects.#parse(url);
    if (!from || !to) return false;
    const isUpgrade = from.protocol === "http:" && to.protocol === "https:" && !from.port && !to.port;
    return from.origin === to.origin || (isUpgrade && from.hostname === to.hostname);
  }

  static #isBack(home: string, url: string) {
    if (HomeRedirects.isWithin(home, url)) return true;
    const [from, to] = [HomeRedirects.#parse(home), HomeRedirects.#parse(url)];
    const isLoopback = (at: URL | null) => /^(localhost|127\.[\d.]+|\[::1\])$/.test(at?.hostname ?? "");
    return isLoopback(from) && isLoopback(to) && from?.port === to?.port;
  }

  static #parse(url: string): URL | null {
    try {
      return new URL(url, globalThis.location?.href);
    } catch {
      return null;
    }
  }
}
