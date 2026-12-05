import { TrustedProxy } from "akanjs/common";
import { HttpPeer } from "../signal/httpPeer";

export class ForwardedPrefix {
  static readonly header = "x-forwarded-prefix";
  static readonly #shape = /^(\/[A-Za-z0-9._~-]+)+$/;
  static readonly #carried = new WeakMap<Request, string | null>();

  //? Security: the prefix is written into the document's `<base>`, which decides where its scripts load from, and
  //? names the MCP resource a token is checked against. Few proxies overwrite this header, so one at a loopback or
  //? private address would pass a caller's own through: it counts only over a unix socket or from a proxy the
  //? operator listed, and only as plain path segments.
  static of(req: Request): string | null {
    const carried = ForwardedPrefix.#carried.get(req);
    if (carried !== undefined) return carried;
    const value = req.headers.get(ForwardedPrefix.header);
    if (!value || !ForwardedPrefix.#shape.test(value)) return null;
    if (value.split("/").some((segment) => segment === "." || segment === "..")) return null;
    return ForwardedPrefix.fromPeer(HttpPeer.of(req)) ? value : null;
  }

  static fromPeer(peer: { address: string } | null | undefined): boolean {
    return peer === null || (peer !== undefined && TrustedProxy.isListed(peer.address));
  }

  //* A request a proxy rebuilt has no socket behind it, so it keeps the answer its original had.
  static carry(target: Request, source: Request) {
    if (target !== source) ForwardedPrefix.#carried.set(target, ForwardedPrefix.of(source));
  }
}
