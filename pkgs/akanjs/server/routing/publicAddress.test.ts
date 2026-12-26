import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { AppHosts, TrustedProxy } from "akanjs/common";
import { ForwardedPrefix } from "../../signal/forwardedPrefix";
import { SignalContext } from "../../signal/signalContext";
import { makeAkanChildProxyHeaders } from "../akanAppHeaders";
import { PublicAddress } from "./publicAddress";

beforeAll(() => {
  Object.assign(process.env, {
    AKAN_PUBLIC_APP_NAME: "probe",
    AKAN_PUBLIC_REPO_NAME: "akan",
    AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
    AKAN_PUBLIC_ENV: "main",
  });
});
afterEach(() => {
  AppHosts.reset();
  TrustedProxy.reset();
  SignalContext.setHttpPeerResolver(null);
  delete process.env[ForwardedPrefix.adoptEnv];
});

const addressOf = (host: string, headers: Record<string, string> = {}, peer = "127.0.0.1") => {
  SignalContext.setHttpPeerResolver(() => ({ address: peer, port: 1 }));
  return PublicAddress.of(new Request(`http://${host}/openapi.json`, { headers: { host, ...headers } }));
};
const https = { "x-forwarded-proto": "https" };

describe("PublicAddress", () => {
  test("is the origin the browser used, for this machine, an address and a name the app declares", () => {
    AppHosts.declare(["shop.example.com"]);
    expect(addressOf("localhost:8282")).toBe("http://localhost:8282");
    expect(addressOf("192.168.0.5:8282", {}, "192.168.0.9")).toBe("http://192.168.0.5:8282");
    expect(addressOf("203.0.113.5:8282", {}, "198.51.100.4")).toBe("http://203.0.113.5:8282");
    expect(addressOf("shop.example.com", https)).toBe("https://shop.example.com");
    expect(addressOf("probe-main.example.com", https)).toBe("https://probe-main.example.com");
    expect(addressOf("10.0.0.7:8282", { ...https, "x-forwarded-host": "shop.example.com" })).toBe(
      "https://shop.example.com",
    );
  });

  test("is unknown for a name the app does not declare, however it was sent", () => {
    expect(addressOf("evil.example", https)).toBeNull();
    expect(addressOf("localhost:8282", { ...https, "x-forwarded-host": "evil.example" })).toBeNull();
    expect(addressOf("localhost:8282", { "x-forwarded-host": "localhost:8282/evil?" })).toBe("http://localhost:8282");
  });

  test("is unknown where a proxy did not say that it ended TLS, or what host was asked for", () => {
    AppHosts.declare(["shop.example.com"]);
    expect(addressOf("shop.example.com")).toBeNull();
    expect(addressOf("127.0.0.1:8282", { "x-real-ip": "198.51.100.4" })).toBeNull();
    expect(addressOf("localhost:8282", {}, "198.51.100.4")).toBeNull();
    expect(addressOf("localhost:8282", {}, "172.17.0.1")).toBe("http://localhost:8282");
  });

  test("is the same through the gateway, which hands a replica the headers it settled", () => {
    AppHosts.declare(["shop.example.com"]);
    const through = (host: string, peer: string, headers: Record<string, string> = {}) => {
      const outside = new Request(`http://${host}/openapi.json`, { headers: { host, ...headers } });
      const settled = makeAkanChildProxyHeaders(outside, 0, { address: peer, port: 1, family: "IPv4" });
      SignalContext.setHttpPeerResolver(() => ({ address: "127.0.0.1", port: 1 }));
      return PublicAddress.of(new Request("http://akan-child/openapi.json", { headers: settled }));
    };
    const shop = { ...https, "x-forwarded-host": "shop.example.com" };
    expect(through("localhost:8282", "127.0.0.1")).toBe("http://localhost:8282");
    expect(through("10.0.0.7:8282", "10.0.0.2", shop)).toBe("https://shop.example.com");
    expect(through("evil.example", "198.51.100.4")).toBeNull();
    expect(through("localhost:8282", "198.51.100.4", shop)).toBeNull();
  });

  test("holds the mount a listed proxy names, and is unknown where one is named by anybody else", () => {
    const mounted = { "x-forwarded-prefix": "/apps/shop" };
    expect(addressOf("localhost:8282", mounted)).toBeNull();
    process.env[ForwardedPrefix.adoptEnv] = "trusted-proxies";
    TrustedProxy.configure("127.0.0.1");
    expect(addressOf("localhost:8282", mounted)).toBe("http://localhost:8282/apps/shop");
    expect(addressOf("localhost:8282", mounted, "10.0.0.2")).toBeNull();
    expect(addressOf("localhost:8282", { "x-forwarded-prefix": "/../x" })).toBeNull();
  });
});
