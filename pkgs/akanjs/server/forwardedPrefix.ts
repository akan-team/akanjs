import { TrustedProxy } from "akanjs/common";
import { HttpPeer } from "../signal/httpPeer";

export class ForwardedPrefix {
  static readonly header = "x-forwarded-prefix";
  static readonly adoptEnv = "AKAN_PREFIX_ADOPT";
  static readonly #shape = /^(\/[A-Za-z0-9._~-]+)+$/;

  //? Security: the prefix is written into the document's `<base>`, which decides where its scripts load from, and
  //? names the MCP resource a token is checked against. Most proxies pass this header through as the caller sent it,
  //? so it counts over a unix socket, which a host opens, and from a listed proxy only once the operator says that
  //? proxy writes it; and only as plain path segments.
  static of(req: Request): string | null {
    const value = req.headers.get(ForwardedPrefix.header);
    if (!value || !ForwardedPrefix.fits(value)) return null;
    return ForwardedPrefix.fromPeer(HttpPeer.of(req)) ? value : null;
  }

  static fits(prefix: string): boolean {
    if (!ForwardedPrefix.#shape.test(prefix)) return false;
    return !prefix.split("/").some((segment) => segment === "." || segment === "..");
  }

  static fromPeer(peer: { address: string } | null | undefined): boolean {
    if (peer === null) return true;
    return !!peer && process.env[ForwardedPrefix.adoptEnv] === "trusted-proxies" && TrustedProxy.isListed(peer.address);
  }
}
