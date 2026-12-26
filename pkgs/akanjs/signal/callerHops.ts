import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { IpLiteral, TrustedProxy } from "akanjs/common";
import { HostContext } from "./hostContext";
import { HttpPeer } from "./httpPeer";
import { OwnCall } from "./ownCall";

type Peer = { address: string } | null | undefined;

//* What judging a caller's address by another proxy list takes: the peer of the first server of this app that was
//* reached, and what that peer recorded. A hop inside the app (the gateway to its replica, a host to the app it hosts, a
//* page's render to its own server) sends the address on as `AKAN_TRUSTED_PROXIES` already settled it, and this beside it.
export class CallerHops {
  static readonly header = "x-akan-caller-hops";
  static readonly chainLimit = 32;
  static readonly #ownKey = randomBytes(32).toString("base64url");
  //? No address: a walk that gets this far ends, as it does at a hop it cannot read.
  static readonly #unread = "-";
  readonly #peer: string;
  readonly #realIp: string;
  readonly #chain: string;

  private constructor(peer: string, realIp: string, chain: string) {
    this.#peer = peer;
    this.#realIp = realIp;
    this.#chain = chain;
  }

  /** `null` where they are not known: a call no socket brought, or one over a unix socket that says nothing of them. */
  static of(req: Request): CallerHops | null {
    return CallerHops.from(HttpPeer.sourceOf(req).headers, HttpPeer.of(req));
  }

  static from(headers: Headers, peer: Peer, key = CallerHops.#key()): CallerHops | null {
    if (peer === undefined) return null;
    //? Security: this app's own call over loopback never holds `x-forwarded-for`, and a proxy's request nearly always does.
    if (peer === null || (TrustedProxy.isLoopback(peer.address) && !headers.has("x-forwarded-for"))) {
      const handedOn = CallerHops.#open(headers.get(CallerHops.header), key);
      if (handedOn !== undefined) return handedOn;
    }
    if (!peer) return null;
    const realIp = IpLiteral.parse(headers.get("x-real-ip") ?? "") ?? "";
    return new CallerHops(peer.address, realIp, CallerHops.#nearest(headers.get("x-forwarded-for") ?? ""));
  }

  static #nearest(forwardedFor: string): string {
    const hops = forwardedFor.split(",").filter((hop) => hop.trim());
    const nearest = hops.slice(-CallerHops.chainLimit).map((hop) => IpLiteral.parse(hop) ?? CallerHops.#unread);
    const kept = nearest.slice(nearest.lastIndexOf(CallerHops.#unread) + 1);
    return (kept.length < hops.length ? [CallerHops.#unread, ...kept] : kept).join(",");
  }

  addressBy(proxies: string): string | null {
    const recorded = new Headers({ "x-real-ip": this.#realIp, "x-forwarded-for": this.#chain });
    return TrustedProxy.clientAddressBy(proxies, recorded, this.#peer);
  }

  //? Security: signed, since a proxy on this machine hands a caller's own headers on from loopback, and with the value
  //? of one caller no other can be claimed. Unknown hops are signed too: left out, the next hop would believe this one.
  static sealed(hops: CallerHops | null, key = CallerHops.#key()): string {
    const said = hops ? [hops.#peer, hops.#realIp, hops.#chain].join(";") : ";;";
    return `${CallerHops.#macOf(said, key)};${said}`;
  }

  /** What a gateway, whose key is in its replicas' env and not its own, sets on the request it relays. */
  static handedOn(headers: Headers, peer: Peer, key: string): string {
    return CallerHops.sealed(CallerHops.from(headers, peer, key), key);
  }

  //* The one a gateway gave its replicas, or a host this app; a server on its own opens only what it sealed itself.
  static #key(): string {
    return process.env[OwnCall.keyEnv] || process.env[HostContext.tokenEnv] || CallerHops.#ownKey;
  }

  static #open(sealed: string | null, key: string): CallerHops | null | undefined {
    const at = sealed?.indexOf(";") ?? -1;
    if (!sealed || at < 0) return undefined;
    const said = sealed.slice(at + 1);
    const given = Buffer.from(sealed.slice(0, at));
    const expected = Buffer.from(CallerHops.#macOf(said, key));
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
    const [peer, realIp = "", chain = ""] = said.split(";");
    return peer ? new CallerHops(peer, realIp, chain) : null;
  }

  static #macOf(said: string, key: string): string {
    return createHmac("sha256", key).update(`akan-caller-hops\n${said}`).digest("base64url");
  }
}
