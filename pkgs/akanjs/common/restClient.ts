import { AbortSignals } from "./abortSignals";
import { isJsonContentType } from "./requestOrigin";
import { RestRequestError } from "./restRequestError";
import { trimTrailingSlashes } from "./trimSlashes";

export interface RestClientOptions {
  baseUrl?: string;
  headers?: HeadersInit;
  timeout?: number;
}

export interface RestRequestOptions extends Omit<RequestInit, "body" | "headers" | "method"> {
  headers?: HeadersInit;
  timeout?: number;
}

const maxExcerpt = 200;

export class RestClient {
  readonly baseUrl: string;
  readonly headers: Headers;
  readonly timeout: number | undefined;

  constructor(options: string | RestClientOptions = {}) {
    const normalized = typeof options === "string" ? { baseUrl: options } : options;
    this.baseUrl = trimTrailingSlashes(normalized.baseUrl ?? "");
    this.headers = new Headers(normalized.headers);
    this.timeout = normalized.timeout;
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
      const response = await fetch(address, {
        ...options,
        method,
        ...body,
        headers: this.#makeHeaders(headers, options.headers),
        signal,
      });
      if (!response.ok) throw await RestClient.#refusalOf(method, address, response);
      return await RestClient.#answerOf<Returns>(response);
    } finally {
      dispose();
    }
  }

  static async #answerOf<Returns>(response: Response): Promise<Returns> {
    const text = await response.text();
    if (!text) return undefined as Returns;
    return (isJsonContentType(response.headers.get("content-type")) ? JSON.parse(text) : text) as Returns;
  }

  //? A 502, whatever the outside service answered: its 401 or 404 is about this app's own key and address, and as this
  //? server's it would tell a visitor that their session is over or their page is gone. A query may hold a key.
  static async #refusalOf(method: string, address: string, response: Response) {
    const { status } = response;
    const body = await response.text();
    const place = address.replace(/^https?:\/\/([^/?#]*@)?/, "").replace(/[?#].*/, "");
    const excerpt = body && `: ${body.slice(0, maxExcerpt)}`;
    return new RestRequestError("requestFailed", `${method} ${place} answered ${status}${excerpt}`, {
      statusCode: 502,
      data: { status, body },
    });
  }

  #makeUrl(url: string) {
    if (/^https?:\/\//.test(url) || !this.baseUrl) return url;
    return `${this.baseUrl}${url.startsWith("/") ? url : `/${url}`}`;
  }

  #makeHeaders(...headersList: Array<HeadersInit | undefined>) {
    const headers = new Headers(this.headers);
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
