import { afterEach, describe, expect, test } from "bun:test";
import { TrustedProxy } from "akanjs/common";
import { copyBunRequestFields } from "../server/proxy/webProxyRunner";
import { AppWsData } from "../server/routing/appWsData";
import { CallerHops } from "./callerHops";
import { SignalContext } from "./signalContext";

type Peer = { address: string; port: number } | null | undefined;

const office = "10.0.0.2";
const sent = (headers: Record<string, string>) => new Request("http://app.example/api/x", { headers });
const from = (peer: Peer) => SignalContext.setHttpPeerResolver(() => peer);
const at = (address: string) => ({ address, port: 50_000 });

afterEach(() => {
  SignalContext.setHttpPeerResolver(null);
  TrustedProxy.reset();
});

describe("SignalContext.clientIpOf(req, { proxies })", () => {
  test("judges the peer and the chain of this request, and leaves the server's own answer as it was", () => {
    const req = sent({ "x-forwarded-for": "203.0.113.9, 10.0.0.3", "x-real-ip": "203.0.113.9" });
    from(at(office));
    expect(SignalContext.clientIpOf(req, { proxies: office })).toBe("10.0.0.3");
    expect(SignalContext.clientIpOf(req, { proxies: "10.0.0.0/8" })).toBe("203.0.113.9");
    expect(SignalContext.clientIpOf(req, { proxies: "none" })).toBe(office);
    expect(SignalContext.clientIpOf(req)).toBe("203.0.113.9");
    expect(TrustedProxy.isTrusted("10.0.0.3")).toBe(true);
  });

  test("answers alike for a request a wrapper rebuilt, whatever headers the wrapper wrote", () => {
    const dispatched = sent({ "x-forwarded-for": "203.0.113.9, 10.0.0.3" });
    SignalContext.setHttpPeerResolver((req) => (req === dispatched ? at(office) : null));
    const rebuilt = copyBunRequestFields(sent({ "x-forwarded-for": "198.51.100.1", "x-real-ip": "::1" }), dispatched);
    const twice = copyBunRequestFields(sent({}), rebuilt);
    for (const req of [dispatched, rebuilt, twice]) {
      expect(SignalContext.clientIpOf(req, { proxies: office })).toBe("10.0.0.3");
      expect(SignalContext.clientIpOf(req)).toBe("203.0.113.9");
    }
  });

  test("gives the peer for whatever a caller off the list claims", () => {
    from(at("198.51.100.7"));
    const claims: Record<string, string>[] = [
      { "x-forwarded-for": "203.0.113.9" },
      { "x-real-ip": "203.0.113.9" },
      { "x-akan-caller-hops": CallerHops.sealed(null) },
      { "x-akan-caller-hops": sealedFor("203.0.113.9") },
    ];
    for (const claim of claims) expect(SignalContext.clientIpOf(sent(claim), { proxies: office })).toBe("198.51.100.7");
  });

  test("believes a peer a wider list names no further than that list goes", () => {
    const arrives = () => sent({ "x-forwarded-for": "192.0.2.1, 203.0.113.9, 198.51.100.8", "x-real-ip": "192.0.2.1" });
    TrustedProxy.configure("none");
    from(at("198.51.100.7"));
    const req = arrives();
    expect(SignalContext.clientIpOf(req)).toBe("198.51.100.7");
    expect(SignalContext.clientIpOf(req, { proxies: "198.51.100.0/24" })).toBe("203.0.113.9");
    expect(SignalContext.clientIpOf(req, { proxies: "198.51.100.8" })).toBe("198.51.100.7");
    from(at("203.0.113.50"));
    expect(SignalContext.clientIpOf(arrives(), { proxies: "198.51.100.0/24" })).toBe("203.0.113.50");
  });

  test("knows no address where no hop is known", () => {
    const req = sent({ "x-forwarded-for": "203.0.113.9", "x-real-ip": "203.0.113.9" });
    for (const peer of [undefined, null]) {
      from(peer);
      expect(SignalContext.clientIpOf(req, { proxies: "*" })).toBeNull();
    }
    from(null);
    expect(SignalContext.clientIpOf(req)).toBe("203.0.113.9");
  });
});

const sealedFor = (address: string) => {
  const hops = CallerHops.from(new Headers({ "x-forwarded-for": address }), { address: office });
  return CallerHops.sealed(hops);
};

describe("CallerHops handed on inside an app", () => {
  const handed = (value: string) => sent({ "x-akan-caller-hops": value, "x-real-ip": "192.0.2.1" });

  test("are read from this app's own hop: a unix socket or loopback", () => {
    for (const peer of [null, at("127.0.0.1"), at("::1"), at("::ffff:127.0.0.1")]) {
      from(peer);
      expect(SignalContext.clientIpOf(handed(sealedFor("203.0.113.9")), { proxies: office })).toBe("203.0.113.9");
      expect(SignalContext.clientIpOf(handed(sealedFor("203.0.113.9")), { proxies: "none" })).toBe(office);
    }
  });

  test("are not taken from loopback in another's signature, nor changed under this app's", () => {
    const signed = sealedFor("203.0.113.9");
    const byAnother = CallerHops.sealed(CallerHops.from(new Headers(), { address: "203.0.113.9" }), "another key");
    from(at("127.0.0.1"));
    for (const value of ["", "x", ";;;", byAnother, signed.replace("203.0.113.9", "203.0.113.8"), `${signed},10.0.0.2`])
      expect(SignalContext.clientIpOf(handed(value), { proxies: "none" })).toBe("192.0.2.1");
    from(null);
    expect(SignalContext.clientIpOf(handed(byAnother), { proxies: "none" })).toBeNull();
  });

  test("are not read from a request a proxy on this machine handed on, which names its caller itself", () => {
    from(at("127.0.0.1"));
    const proxied = sent({ "x-akan-caller-hops": sealedFor("203.0.113.9"), "x-forwarded-for": "198.51.100.77" });
    expect(SignalContext.clientIpOf(proxied, { proxies: office })).toBe("198.51.100.77");
  });

  test("stay unknown on every further hop once they are", () => {
    from(at("127.0.0.1"));
    expect(SignalContext.clientIpOf(handed(CallerHops.sealed(null)), { proxies: "*" })).toBeNull();
  });

  test("keep a chain of any length short, and end a walk where it was cut or could not be read", () => {
    const trusted = Array.from({ length: 500 }, (_, idx) => `10.1.${idx >> 8}.${idx & 255}`);
    const through = (chain: string[]) => {
      const sealed = CallerHops.sealed(
        CallerHops.from(new Headers({ "x-forwarded-for": chain.join(", ") }), at(office)),
      );
      from(null);
      return { size: sealed.length, address: SignalContext.clientIpOf(handed(sealed), { proxies: "10.0.0.0/8" }) };
    };
    const long = through(["203.0.113.9", ...trusted]);
    expect(long.size).toBeLessThan(600);
    expect(long.address).toBe(trusted.at(-CallerHops.chainLimit) ?? null);
    expect(through(["203.0.113.9", ...trusted.slice(0, 31)]).address).toBe("203.0.113.9");
    expect(through(["203.0.113.9", "unknown", "10.1.0.1"]).address).toBe("10.1.0.1");
    expect(through(["unknown", "203.0.113.9", "10.1.0.1"]).address).toBe("203.0.113.9");
  });

  test("are kept for the life of a socket from its handshake", () => {
    from(at(office));
    const hops = AppWsData.fromRequest(sent({ "x-forwarded-for": "203.0.113.9, 10.0.0.3" })).hops;
    from(undefined);
    expect(hops?.addressBy(office)).toBe("10.0.0.3");
    expect(AppWsData.fromRequest(sent({ "x-forwarded-for": "203.0.113.9" })).hops).toBeNull();
  });
});
