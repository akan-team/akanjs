import type { HttpPeerResolver } from "./signalContext";

export class HttpPeer {
  static resolver: HttpPeerResolver | null = null;
  static readonly #sources = new WeakMap<Request, Request>();

  static of(req: Request): ReturnType<HttpPeerResolver> {
    return HttpPeer.resolver?.(HttpPeer.#sources.get(req) ?? req);
  }

  //* A request a wrapper rebuilt has no socket of its own: it answers with the peer of the one it was made from.
  static carry(target: Request, source: Request) {
    if (target !== source) HttpPeer.#sources.set(target, HttpPeer.#sources.get(source) ?? source);
  }
}
