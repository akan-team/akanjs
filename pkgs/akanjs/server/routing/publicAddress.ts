import { AppHosts, IpLiteral, originFromRequest, TrustedProxy } from "akanjs/common";
import { ForwardedPrefix } from "../../signal/forwardedPrefix";
import { SignalContext } from "../../signal/signalContext";

/** Where a request says it reached this app: the origin and the path the app is mounted under. */
export class PublicAddress {
  /** What tells two addresses apart, for a cache in front of an answer that holds one. */
  static readonly vary = `host, x-forwarded-host, x-forwarded-proto, ${ForwardedPrefix.header}`;

  /** `null` where the request does not settle it, so an answer names a relative address instead. */
  static of(req: Request): string | null {
    const mount = ForwardedPrefix.of(req);
    if (!mount && req.headers.has(ForwardedPrefix.header)) return null;
    const url = new URL(originFromRequest(req.headers, new URL(req.url)));
    return PublicAddress.#isKnown(url, req) ? `${url.origin}${mount ?? ""}` : null;
  }

  //? Security: any caller writes the Host, so only a name this app answers to is repeated. A proxy may hide two things:
  //? the TLS it ended, and then a client told `http` would send its token in the clear; and the host itself behind this
  //? machine's own, which a caller from outside cannot have used.
  static #isKnown({ protocol, host }: URL, req: Request): boolean {
    if (!AppHosts.isRebindSafe(host)) return false;
    const address = IpLiteral.parse(host);
    const name = AppHosts.nameOf(host) ?? "";
    const isInside = address
      ? TrustedProxy.isPrivateAddress(address)
      : name === "localhost" || name.endsWith(".localhost");
    if (!isInside) return protocol === "https:" || !!address;
    const caller = SignalContext.clientIpOf(req);
    return !caller || TrustedProxy.isPrivateAddress(caller);
  }
}
