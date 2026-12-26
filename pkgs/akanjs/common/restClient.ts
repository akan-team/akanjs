import { AbortSignals } from "./abortSignals";
import { HomeRedirects } from "./homeRedirects";
import { OutsideCalls } from "./OutsideCalls";
import { OutsideRefusal } from "./outsideRefusal";
import { isJsonContentType } from "./requestOrigin";
import { trimTrailingSlashes } from "./trimSlashes";

export interface RestClientOptions {
  baseUrl?: string;
  headers?: HeadersInit;
  timeout?: number;
  /** A fixed word for the service. On a server its calls are then measured as `outsideCall(name, …)` measures one. */
  name?: string;
}

export interface RestRequestOptions extends Omit<RequestInit, "body" | "headers" | "method"> {
  headers?: HeadersInit;
  timeout?: number;
}

export class RestClient {
  readonly baseUrl: string;
  readonly headers: Headers;
  readonly timeout: number | undefined;
  readonly name: string | undefined;

  constructor(options: string | RestClientOptions = {}) {
    const normalized = typeof options === "string" ? { baseUrl: options } : options;
    this.baseUrl = trimTrailingSlashes(normalized.baseUrl ?? "");
    this.headers = new Headers(normalized.headers);
    this.timeout = normalized.timeout;
    this.name = normalized.name;
  }

  async get<Returns>(url: string, options?: RestRequestOptions): Promise<Returns> {
    return await this.#request<Returns>("GET", url, undefined, options);
  }

  async post<Returns>(url: string, data?: unknown, options?: RestRequestOptions): Promise<Returns> {
    return await this.#request<Returns>("POST", url, data, options);
  }

  async put<Returns>(url: string, data?: unknown, options?: RestRequestOptions): Promise<Returns> {
    return await this.#request<Returns>("PUT", url, data, options);
  }

  async delete<Returns>(url: string, options?: RestRequestOptions): Promise<Returns> {
    return await this.#request<Returns>("DELETE", url, undefined, options);
  }

  async #request<Returns>(
    method: string,
    url: string,
    data?: unknown,
    options: RestRequestOptions = {},
  ): Promise<Returns> {
    const { headers, ...body } = this.#makeBody(data);
    const address = this.#makeUrl(url);
    const timeout = options.timeout ?? this.timeout;
    const { signal, dispose } = AbortSignals.join([options.signal, timeout ? AbortSignal.timeout(timeout) : undefined]);
    try {
      return await OutsideCalls.observed(this.name, async () => {
        const response = await this.#send(address, RestClient.#merged(headers, options.headers), {
          ...options,
          method,
          ...body,
          signal,
        });
        if (!response.ok) throw await RestClient.#refusalOf(method, address, response);
        return await RestClient.#answerOf<Returns>(response);
      });
    } finally {
      dispose();
    }
  }

  static async #answerOf<Returns>(response: Response): Promise<Returns> {
    const text = await response.text();
    if (!text) return undefined as Returns;
    return (isJsonContentType(response.headers.get("content-type")) ? JSON.parse(text) : text) as Returns;
  }

  static async #refusalOf(method: string, address: string, response: Response) {
    //? In a browser an address may be relative, and a stand-in for `fetch` may leave the answer without one.
    const { host } = new URL(address, response.url || "http://localhost");
    return OutsideRefusal.of({ method, host, status: response.status, body: await response.text() });
  }

  #makeUrl(url: string) {
    if (/^https?:\/\//.test(url) || !this.baseUrl) return url;
    return `${this.baseUrl}${url.startsWith("/") ? url : `/${url}`}`;
  }

  //? Security: the shared headers may hold a key, and an address may come from elsewhere, such as an answer's "next"
  //? link, so they stay with the server of `baseUrl`. A redirect out of it is followed here, as `fetch` drops
  //? `authorization` there but no key of another name. A browser hides where a redirect leads, so there `fetch` follows.
  async #send(url: string, named: Headers, init: RequestInit): Promise<Response> {
    const home = this.baseUrl || url;
    if (!HomeRedirects.isWithin(home, url)) return await fetch(url, { ...init, headers: named });
    const headers = RestClient.#merged(this.headers, named);
    const isFollowed = (init.redirect ?? "follow") === "follow" && typeof window === "undefined";
    if (!isFollowed || [...this.headers].length === 0) return await fetch(url, { ...init, headers });
    return await HomeRedirects.fetch(url, { ...init, headers }, { home, outside: named });
  }

  static #merged(...headersList: Array<HeadersInit | undefined>) {
    const headers = new Headers();
    for (const headerList of headersList) {
      new Headers(headerList).forEach((value, key) => {
        headers.set(key, value);
      });
    }
    return headers;
  }

  #makeBody(data: unknown): { body?: BodyInit; headers?: HeadersInit; duplex?: "half" } {
    if (data === undefined) return {};
    //? Browsers refuse a stream as a body without `duplex`.
    if (data instanceof ReadableStream) return { body: data, duplex: "half" };
    if (
      typeof data === "string" ||
      data instanceof FormData ||
      data instanceof URLSearchParams ||
      data instanceof Blob ||
      data instanceof ArrayBuffer ||
      ArrayBuffer.isView(data)
    )
      return { body: data as BodyInit };
    return {
      body: JSON.stringify(data),
      headers: { "Content-Type": "application/json" },
    };
  }
}
