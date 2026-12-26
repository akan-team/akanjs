import { TrustedProxy } from "akanjs/common";
import type { HttpPeerResolver } from "./signalContext";

export class HttpPeer {
  static resolver: HttpPeerResolver | null = null;
  static hangUp: ((req: Request) => void) | null = null;
  static readonly #sources = new WeakMap<Request, Request>();
  static readonly #seen = new WeakMap<Request, NonNullable<ReturnType<HttpPeerResolver>>>();

  //? Kept from the first asking, as the request comes in: Bun names no peer for a caller who has left since.
  static of(req: Request): ReturnType<HttpPeerResolver> {
    const source = HttpPeer.sourceOf(req);
    const seen = HttpPeer.#seen.get(source);
    if (seen) return seen;
    const peer = HttpPeer.resolver?.(source);
    if (peer) HttpPeer.#seen.set(source, peer);
    return peer;
  }

  // A `null` peer is an addressless unix socket (a local hop); `undefined`, as with no resolver, is an unknown one.
  static callerBy(headers: Headers, peer: ReturnType<HttpPeerResolver>): string | null {
    return TrustedProxy.clientAddress(headers, peer === undefined ? undefined : (peer?.address ?? null));
  }

  static isTrusted(peer: ReturnType<HttpPeerResolver>): boolean {
    return peer === null || TrustedProxy.isTrusted(peer?.address);
  }

  /** The request Bun dispatched, whichever wrapper rebuilt this one. */
  static sourceOf(req: Request): Request {
    return HttpPeer.#sources.get(req) ?? req;
  }

  /** Closes the caller's connection under a half-sent answer; false where no server is bound to do it. */
  static cut(req: Request): boolean {
    const { hangUp } = HttpPeer;
    if (!hangUp) return false;
    //? A tick later, since `ServerLimits.holdOpen` sets the connection's own limit back as the handler returns.
    setTimeout(() => hangUp(HttpPeer.sourceOf(req)), 0);
    return true;
  }

  //* A request a wrapper rebuilt has no socket of its own: it answers with the peer of the one it was made from.
  static carry(target: Request, source: Request) {
    if (target !== source) HttpPeer.#sources.set(target, HttpPeer.sourceOf(source));
  }
}
