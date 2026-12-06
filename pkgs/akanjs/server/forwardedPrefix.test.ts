import { afterEach, describe, expect, test } from "bun:test";
import { TrustedProxy } from "../common/TrustedProxy";
import { HttpPeer } from "../signal/httpPeer";
import { ForwardedPrefix } from "./forwardedPrefix";
import { copyBunRequestFields } from "./proxy/webProxyRunner";

const asked = (prefix: string) => new Request("http://app/en", { headers: { "x-forwarded-prefix": prefix } });

afterEach(() => {
  HttpPeer.resolver = null;
  TrustedProxy.reset();
  delete process.env[ForwardedPrefix.adoptEnv];
});

describe("ForwardedPrefix", () => {
  test("believes a plain path over a unix socket, and from a listed proxy only once told that proxy writes it", () => {
    expect(ForwardedPrefix.of(asked("/apps/ticket"))).toBeNull();
    for (const address of ["203.0.113.9", "127.0.0.1", "::1", "10.0.0.2", "192.168.0.7"]) {
      HttpPeer.resolver = () => ({ address, port: 4000 });
      expect([address, ForwardedPrefix.of(asked("/apps/ticket"))]).toEqual([address, null]);
    }
    TrustedProxy.configure("10.0.0.0/8");
    HttpPeer.resolver = () => ({ address: "10.0.0.2", port: 4000 });
    expect(ForwardedPrefix.of(asked("/apps/ticket"))).toBeNull();
    process.env[ForwardedPrefix.adoptEnv] = "trusted-proxies";
    expect(ForwardedPrefix.of(asked("/apps/ticket"))).toBe("/apps/ticket");
    HttpPeer.resolver = () => ({ address: "192.168.0.7", port: 4000 });
    expect(ForwardedPrefix.of(asked("/apps/ticket"))).toBeNull();
    HttpPeer.resolver = () => ({ address: "127.0.0.1", port: 4000 });
    expect(ForwardedPrefix.of(asked("/apps/ticket"))).toBeNull();
    HttpPeer.resolver = () => null;
    expect(ForwardedPrefix.of(asked("/apps/ticket"))).toBe("/apps/ticket");
    expect(ForwardedPrefix.of(asked("/a_b/c-d.e~f"))).toBe("/a_b/c-d.e~f");
    expect(ForwardedPrefix.of(new Request("http://app/en"))).toBeNull();
  });

  test("a request a proxy rebuilt keeps the answer of the one it came from", () => {
    HttpPeer.resolver = () => null;
    const source = asked("/apps/ticket");
    const rebuilt = new Request("http://app/en/home", { headers: source.headers });
    const forged = asked("/apps/other");
    HttpPeer.resolver = (req) => (req === source ? null : undefined);
    expect(ForwardedPrefix.of(rebuilt)).toBeNull();
    copyBunRequestFields(rebuilt, source);
    expect(ForwardedPrefix.of(rebuilt)).toBe("/apps/ticket");
    const again = copyBunRequestFields(new Request("http://app/en/next", { headers: rebuilt.headers }), rebuilt);
    expect(ForwardedPrefix.of(again)).toBe("/apps/ticket");
    const plain = copyBunRequestFields(new Request("http://app/en/home", { headers: forged.headers }), forged);
    expect(ForwardedPrefix.of(plain)).toBeNull();
  });

  test("refuses anything but plain path segments", () => {
    HttpPeer.resolver = () => null;
    for (const prefix of [
      "apps",
      "/",
      "/apps/",
      "//evil.example",
      "/apps/../x",
      "/./x",
      '/a"b',
      "/a b",
      "/a?b",
      "/a#b",
      "/a<b",
    ])
      expect([prefix, ForwardedPrefix.of(asked(prefix))]).toEqual([prefix, null]);
  });
});
