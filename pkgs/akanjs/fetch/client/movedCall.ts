import { enclosedCallContract } from "../../common/enclosedCall";

export interface SentCall {
  url: string;
  init: RequestInit;
}

export class MovedCall {
  static readonly limit = 20;
  static readonly #ofTheBody: readonly string[] = ["content-type", "idempotency-key"];
  //? Security: another host is told neither who calls nor how this app's own server is asked.
  static readonly #ofAnyServer: readonly string[] = ["accept", "content-type"];

  /** The call a browser makes next where a server moved one, or `null` for an answer. */
  static after({ url, init }: SentCall, answer: Response): SentCall | null {
    const move = enclosedCallContract.moveIn(answer.headers.get(enclosedCallContract.header));
    if (!move) return null;
    const to = new URL(move.location, url);
    const isSame = move.status === 307 || move.status === 308 || (init.method ?? "GET") === "GET";
    const isHome = to.origin === new URL(url).origin;
    const goes = (name: string) =>
      (isSame || !MovedCall.#ofTheBody.includes(name)) && (isHome || MovedCall.#ofAnyServer.includes(name));
    const headers = Object.fromEntries(
      Object.entries((init.headers ?? {}) as Record<string, string>).filter(([name]) => goes(name.toLowerCase())),
    );
    const { method: _method, body: _body, ...rest } = init;
    return { url: to.href, init: isSame ? { ...init, headers } : { ...rest, headers } };
  }
}
