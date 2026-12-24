import { afterEach, describe, expect, test } from "bun:test";
import { PinnedTarget } from "./pinnedTarget";

const proxyNames = ["https_proxy", "HTTPS_PROXY"] as const;
const proxies = proxyNames.map((name) => process.env[name]);

describe("PinnedTarget", () => {
  afterEach(() => {
    for (const [idx, name] of proxyNames.entries()) {
      const before = proxies[idx];
      if (before === undefined) delete process.env[name];
      else process.env[name] = before;
    }
  });

  test("keeps the name for an egress proxy, which resolves it itself", () => {
    const url = new URL("https://img.example.com/a.png");
    process.env.HTTPS_PROXY = "http://proxy.example.com:3128";
    expect(PinnedTarget.of(url, [{ address: "93.184.216.34" }])).toEqual({ url, headers: {} });
  });

  test("keeps the name for the Host header and the certificate while the url holds the address", () => {
    const { url, headers, tls } = PinnedTarget.of(new URL("https://img.example.com:8443/a.png?x=1"), [
      { address: "2606:4700::1" },
      { address: "93.184.216.34" },
    ]);
    expect(url.href).toBe("https://93.184.216.34:8443/a.png?x=1");
    expect(headers).toEqual({ host: "img.example.com:8443" });
    expect(tls).toEqual({ serverName: "img.example.com" });
  });

  test("offers IPv6 after IPv4, and the url as it is when nothing was resolved", () => {
    const url = new URL("http://img.example.com/a.png");
    const targets = PinnedTarget.perFamily(url, [{ address: "2606:4700::1" }, { address: "93.184.216.34" }]);
    expect(targets.map((target) => target.url.host)).toEqual(["93.184.216.34", "[2606:4700::1]"]);
    expect(targets[0]?.tls).toBeUndefined();
    expect(PinnedTarget.of(url, [])).toEqual({ url, headers: {} });
  });
});
