import type { SerializedArg } from "akanjs/signal";

export const argOf = (
  type: SerializedArg["type"],
  name: string,
  refName = "String",
  extra: Partial<SerializedArg> = {},
): SerializedArg => ({ type, name, refName, ...extra });

export interface SentRequest {
  method: string;
  url: string;
  headers: Headers;
  body: unknown;
  init: RequestInit;
}

const bodyOf = (body: RequestInit["body"]) => {
  if (body instanceof FormData)
    return Object.fromEntries([...new Set(body.keys())].map((key) => [key, body.getAll(key)]));
  return typeof body === "string" ? (JSON.parse(body) as unknown) : undefined;
};

/** Stands in for `fetch`: writes down every request and answers each with the next of `answers`, then with `null`. */
export class SentRequests implements Disposable {
  readonly all: SentRequest[] = [];
  readonly #answers: unknown[];
  readonly #fetch = globalThis.fetch;

  constructor(...answers: unknown[]) {
    this.#answers = answers;
    globalThis.fetch = (async (url: string | URL | Request, init: RequestInit = {}) => {
      const { method = "GET", body } = init;
      this.all.push({ method, url: String(url), headers: new Headers(init.headers), body: bodyOf(body), init });
      const answer = this.#answers.length ? this.#answers.shift() : null;
      if (answer instanceof Error) throw answer;
      return answer instanceof Response ? answer : Response.json(answer);
    }) as typeof fetch;
  }

  /** Each request as `GET https://…`, with what it carries in its body after it. */
  get lines() {
    return this.all.map(({ method, url, body }) =>
      body === undefined ? `${method} ${url}` : [`${method} ${url}`, body],
    );
  }

  headerOf(name: string) {
    return this.all.map(({ headers }) => headers.get(name));
  }

  [Symbol.dispose]() {
    globalThis.fetch = this.#fetch;
  }
}
