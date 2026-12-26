import { afterEach, describe, expect, test } from "bun:test";
import { Logger } from "./Logger";
import { TrustedProxy } from "./TrustedProxy";

const headers = (entries: Record<string, string>) => new Headers(entries);

const captureWarnings = () => {
  const lines: string[] = [];
  const stop = Logger.addSink(({ level, plainMessage }) => {
    if (level === "warn" && plainMessage.includes("TrustedProxy")) lines.push(plainMessage);
  });
  return { lines, stop };
};

describe("TrustedProxy.clientAddress", () => {
  afterEach(() => TrustedProxy.reset());

  test("believes a forwarded address only from a private or loopback peer by default", () => {
    expect(TrustedProxy.clientAddress(headers({ "x-real-ip": "203.0.113.9" }), "127.0.0.1")).toBe("203.0.113.9");
    expect(TrustedProxy.clientAddress(headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.2" }), "10.0.0.2")).toBe(
      "203.0.113.9",
    );
    expect(TrustedProxy.clientAddress(headers({ "x-real-ip": "203.0.113.9" }), "198.51.100.7")).toBe("198.51.100.7");
  });

  test("reads an addressless socket as a local hop and an absent resolver as an unknown one", () => {
    expect(TrustedProxy.clientAddress(headers({ "x-real-ip": "203.0.113.9" }), null)).toBe("203.0.113.9");
    expect(TrustedProxy.clientAddress(headers({}), null)).toBeNull();
    expect(TrustedProxy.clientAddress(headers({ "x-real-ip": "203.0.113.9" }), undefined)).toBeNull();
  });

  test("takes a trusted hop at its word that it cannot name the caller, and an untrusted one never", () => {
    const unnamed = headers({ "x-real-ip": "unknown" });
    for (const list of [null, "none"]) {
      TrustedProxy.configure(list);
      expect(TrustedProxy.clientAddress(unnamed, "127.0.0.1")).toBeNull();
      expect(TrustedProxy.clientAddress(unnamed, null)).toBeNull();
      expect(TrustedProxy.clientAddress(unnamed, "198.51.100.7")).toBe("198.51.100.7");
      const chained = headers({ "x-real-ip": "unknown", "x-forwarded-for": "203.0.113.9" });
      expect(TrustedProxy.clientAddress(chained, "127.0.0.1")).toBe("203.0.113.9");
    }
  });

  test("unwraps a mapped IPv4 peer", () => {
    expect(TrustedProxy.clientAddress(headers({}), "::ffff:198.51.100.7")).toBe("198.51.100.7");
  });

  test("reads x-real-ip, else the leftmost x-forwarded-for entry, while no list is set", () => {
    const appended = headers({ "x-forwarded-for": "198.51.100.7, 203.0.113.9" });
    expect(TrustedProxy.clientAddress(appended, "10.0.0.2")).toBe("198.51.100.7");
    const both = headers({ "x-real-ip": "198.51.100.66", "x-forwarded-for": "203.0.113.9" });
    expect(TrustedProxy.clientAddress(both, "10.0.0.2")).toBe("198.51.100.66");
  });

  test("takes the nearest untrusted hop once any list is set, not the leftmost entry an appending proxy kept", () => {
    const appended = headers({ "x-forwarded-for": "198.51.100.7, 203.0.113.9" });
    for (const list of ["private", "10.0.0.0/8", "none"]) {
      TrustedProxy.configure(list);
      expect(TrustedProxy.clientAddress(appended, "127.0.0.1")).toBe("203.0.113.9");
    }
  });

  test("walks past trusted middle hops to the client", () => {
    TrustedProxy.configure("192.0.2.0/24");
    const chain = headers({ "x-forwarded-for": "198.51.100.7, 192.0.2.9, 192.0.2.10" });
    expect(TrustedProxy.clientAddress(chain, "192.0.2.1")).toBe("198.51.100.7");
  });

  test("prefers the x-forwarded-for walk over an x-real-ip a proxy left in place once a list is set", () => {
    TrustedProxy.configure("private");
    const both = headers({ "x-real-ip": "198.51.100.66", "x-forwarded-for": "203.0.113.9" });
    expect(TrustedProxy.clientAddress(both, "10.0.0.2")).toBe("203.0.113.9");
  });

  test("tells the gateway whether the address came from the headers or the peer", () => {
    expect(TrustedProxy.resolve(headers({ "x-real-ip": "203.0.113.9" }), "10.0.0.2")).toEqual({
      address: "203.0.113.9",
      forwarded: true,
    });
    expect(TrustedProxy.resolve(headers({}), "10.0.0.2")).toEqual({ address: "10.0.0.2", forwarded: false });
    expect(TrustedProxy.resolve(headers({ "x-real-ip": "203.0.113.9" }), "198.51.100.7")).toEqual({
      address: "198.51.100.7",
      forwarded: false,
    });
  });

  test("spells a peer address the way a forwarded one is spelled", () => {
    expect(TrustedProxy.resolve(headers({}), "2001:0DB8:0:0:0:0:0:0001")).toEqual({
      address: "2001:db8::1",
      forwarded: false,
    });
    expect(TrustedProxy.clientAddress(headers({}), "fe80::1%en0")).toBe("fe80::1");
    expect(TrustedProxy.clientAddress(headers({}), " ::ffff:198.51.100.7 ")).toBe("198.51.100.7");
    expect(TrustedProxy.clientAddress(headers({}), "not-an-address")).toBe("not-an-address");
  });

  test("judges a peer again once the proxy list changes", () => {
    expect(TrustedProxy.isTrusted("203.0.113.5")).toBe(false);
    TrustedProxy.configure("203.0.113.0/24");
    expect(TrustedProxy.isTrusted("203.0.113.5")).toBe(true);
    TrustedProxy.configure("");
    expect(TrustedProxy.isTrusted("203.0.113.5")).toBe(false);
  });
});

describe("AKAN_TRUSTED_PROXIES", () => {
  afterEach(() => TrustedProxy.reset());

  test("unset or blank keeps loopback and the private ranges trusted", () => {
    for (const list of [undefined, "", " , "]) {
      TrustedProxy.configure(list);
      for (const peer of ["127.0.0.1", "::1", "10.0.0.5", "172.20.0.1", "192.168.1.1", "169.254.1.1", "fd00::1"])
        expect(TrustedProxy.isTrusted(peer)).toBe(true);
      expect(TrustedProxy.isTrusted("203.0.113.5")).toBe(false);
      const appended = headers({ "x-forwarded-for": "198.51.100.7, 203.0.113.9" });
      expect(TrustedProxy.clientAddress(appended, "10.0.0.5")).toBe("198.51.100.7");
    }
  });

  test("a list replaces the private ranges, so a private peer it leaves out is the client itself", () => {
    TrustedProxy.configure("192.0.2.1/32");
    const forged = headers({ "x-real-ip": "203.0.113.9", "x-forwarded-for": "203.0.113.9" });
    expect(TrustedProxy.clientAddress(forged, "10.0.0.5")).toBe("10.0.0.5");
    expect(TrustedProxy.clientAddress(forged, "192.0.2.1")).toBe("203.0.113.9");
    expect(TrustedProxy.clientAddress(forged, "127.0.0.1")).toBe("203.0.113.9");
  });

  test("warns once, naming the ignored private peer but none of the header values", () => {
    TrustedProxy.configure("192.0.2.1/32");
    const { lines, stop } = captureWarnings();
    try {
      const forged = headers({ "x-real-ip": "203.0.113.9" });
      TrustedProxy.clientAddress(forged, "10.0.0.5");
      TrustedProxy.clientAddress(forged, "10.0.0.6");
      TrustedProxy.clientAddress(headers({ "x-real-ip": "203.0.113.9" }), "198.51.100.7");
    } finally {
      stop();
    }
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("10.0.0.5");
    expect(lines[0]).toContain("a CIDR that holds only your proxies");
    expect(lines[0]).not.toContain("private");
    expect(lines[0]).not.toContain("203.0.113.9");
  });

  test("stays quiet when no list is set or the private peer forwarded nothing", () => {
    const { lines, stop } = captureWarnings();
    try {
      TrustedProxy.clientAddress(headers({ "x-real-ip": "203.0.113.9" }), "198.51.100.7");
      TrustedProxy.configure("192.0.2.1/32");
      TrustedProxy.clientAddress(headers({}), "10.0.0.5");
    } finally {
      stop();
    }
    expect(lines).toEqual([]);
  });

  test("`private` adds the default ranges back to an explicit list", () => {
    TrustedProxy.configure("private, 192.0.2.1");
    expect(TrustedProxy.clientAddress(headers({ "x-real-ip": "203.0.113.9" }), "10.0.0.5")).toBe("203.0.113.9");
    expect(TrustedProxy.isTrusted("192.0.2.1")).toBe(true);
    expect(TrustedProxy.isTrusted("203.0.113.5")).toBe(false);
  });

  test("lists a peer only when an entry spells it: not through the unset default, `*`, or loopback's standing trust", () => {
    const peers = ["127.0.0.1", "::1", "10.0.0.5", "fd00::1", "192.0.2.1", "203.0.113.5"];
    const listed = (list: string | undefined) => {
      TrustedProxy.configure(list);
      return peers.filter((peer) => TrustedProxy.isListed(peer));
    };

    expect(listed(undefined)).toEqual([]);
    expect(listed("")).toEqual([]);
    expect(listed("none")).toEqual([]);
    expect(listed("*")).toEqual([]);
    expect(listed("192.0.2.1")).toEqual(["192.0.2.1"]);
    expect(listed("10.0.0.0/8, 192.0.2.1/32")).toEqual(["10.0.0.5", "192.0.2.1"]);
    expect(listed("private")).toEqual(["10.0.0.5", "fd00::1"]);
    expect(listed("127.0.0.0/8, ::1")).toEqual(["127.0.0.1", "::1"]);
    expect(TrustedProxy.isListed(null)).toBe(false);
    expect(TrustedProxy.isListed("not an address")).toBe(false);
  });

  test("`none` trusts loopback and a unix socket only", () => {
    TrustedProxy.configure("none");
    expect(TrustedProxy.isTrusted("127.0.0.1")).toBe(true);
    expect(TrustedProxy.isTrusted("::1")).toBe(true);
    expect(TrustedProxy.isTrusted("10.0.0.5")).toBe(false);
    expect(TrustedProxy.isTrusted("fd00::1")).toBe(false);
    expect(TrustedProxy.clientAddress(headers({ "x-real-ip": "203.0.113.9" }), null)).toBe("203.0.113.9");
  });

  test("`*` trusts every peer and keeps the default reading, x-real-ip first", () => {
    TrustedProxy.configure("*");
    expect(TrustedProxy.isTrusted("203.0.113.5")).toBe(true);
    const edge = headers({ "x-real-ip": "203.0.113.50", "x-forwarded-for": "198.51.100.66, 203.0.113.50" });
    expect(TrustedProxy.resolve(edge, "198.51.100.1")).toEqual({ address: "203.0.113.50", forwarded: true });
    const chain = headers({ "x-forwarded-for": "198.51.100.7, 203.0.113.9" });
    expect(TrustedProxy.clientAddress(chain, "203.0.113.5")).toBe("198.51.100.7");
  });

  test("`*` beside other entries is ignored, so the list fails closed, and says so once", () => {
    const { lines, stop } = captureWarnings();
    try {
      TrustedProxy.configure("*, 10.0.0.0/8");
      expect(TrustedProxy.isTrusted("198.51.100.1")).toBe(false);
      expect(TrustedProxy.isTrusted("10.1.2.3")).toBe(true);
      const forged = headers({ "x-real-ip": "203.0.113.50", "x-forwarded-for": "203.0.113.50" });
      expect(TrustedProxy.clientAddress(forged, "198.51.100.1")).toBe("198.51.100.1");
      const chain = headers({ "x-forwarded-for": "198.51.100.7, 203.0.113.9" });
      expect(TrustedProxy.clientAddress(chain, "10.0.0.2")).toBe("203.0.113.9");
      TrustedProxy.clientAddress(forged, "198.51.100.2");
      TrustedProxy.configure("*, *");
      expect(TrustedProxy.isTrusted("198.51.100.1")).toBe(true);
    } finally {
      stop();
    }
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"*" is ignored');
  });

  test("ignores an entry that is neither an address nor a CIDR, with a warning", () => {
    const { lines, stop } = captureWarnings();
    try {
      TrustedProxy.configure("10.0.0.0/, proxy.internal, 192.0.2.0/33, 192.0.2.7");
    } finally {
      stop();
    }
    expect(lines).toHaveLength(3);
    expect(TrustedProxy.isTrusted("10.1.2.3")).toBe(false);
    expect(TrustedProxy.isTrusted("192.0.2.7")).toBe(true);
    expect(TrustedProxy.isTrusted("192.0.2.8")).toBe(false);
  });
});

describe("TrustedProxy with no list set", () => {
  afterEach(() => TrustedProxy.reset());

  test("reports once, naming no header value, a forwarded chain whose x-real-ip a proxy did not set", () => {
    TrustedProxy.configure(undefined);
    const { lines, stop } = captureWarnings();
    try {
      const forged = headers({ "x-real-ip": "203.0.113.9", "x-forwarded-for": "198.51.100.7" });
      expect(TrustedProxy.clientAddress(forged, "10.0.0.5")).toBe("203.0.113.9");
      TrustedProxy.clientAddress(headers({ "x-forwarded-for": "203.0.113.9, 198.51.100.7" }), "10.0.0.5");
    } finally {
      stop();
    }
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("AKAN_TRUSTED_PROXIES");
    expect(lines[0]).not.toContain("203.0.113.9");
    expect(lines[0]).not.toContain("198.51.100.7");
  });

  test("stays quiet for a proxy that sets x-real-ip to the hop it appended, and for a loopback peer", () => {
    TrustedProxy.configure(undefined);
    const { lines, stop } = captureWarnings();
    try {
      TrustedProxy.clientAddress(
        headers({ "x-real-ip": "198.51.100.7", "x-forwarded-for": "198.51.100.7" }),
        "10.0.0.5",
      );
      TrustedProxy.clientAddress(headers({ "x-forwarded-for": "203.0.113.9" }), "10.0.0.5");
      TrustedProxy.clientAddress(headers({ "x-forwarded-for": "203.0.113.9, 198.51.100.7" }), "127.0.0.1");
      TrustedProxy.clientAddress(headers({ "x-forwarded-for": "203.0.113.9, 198.51.100.7" }), null);
    } finally {
      stop();
    }
    expect(lines).toEqual([]);
  });
});

describe("TrustedProxy.isPrivateAddress", () => {
  afterEach(() => TrustedProxy.reset());

  test("names every range an outbound fetch must not be pointed at", () => {
    for (const address of [
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "127.0.0.1",
      "169.254.169.254",
      "100.64.0.1",
      "192.0.0.192",
      "0.0.0.0",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "::",
      "fd12::1",
      "fe80::1",
      "fec0::1",
      "ff02::1",
      "::ffff:10.0.0.1",
      "not-an-address",
    ])
      expect(TrustedProxy.isPrivateAddress(address)).toBe(true);
    for (const address of ["93.184.216.34", "8.8.8.8", "192.0.1.1", "2606:4700::6810:84e5", "::ffff:93.184.216.34"])
      expect(TrustedProxy.isPrivateAddress(address)).toBe(false);
  });

  test("judges the IPv4 address an IPv6 notation carries", () => {
    for (const address of [
      "::ffff:7f00:1",
      "::ffff:a00:1",
      "::7f00:1",
      "::ffff:0:7f00:1",
      "64:ff9b::7f00:1",
      "64:ff9b::a9fe:a9fe",
      "64:ff9b:1::1",
      "2002:7f00:1::",
      "2002:c0a8:101::1",
      "2001:0:4136:e378:8000:63bf:80ff:fffe",
    ])
      expect(TrustedProxy.isPrivateAddress(address)).toBe(true);
    for (const address of ["::ffff:5db8:d822", "64:ff9b::808:808", "2002:808:808::1", "2001:4860:4860::8888"])
      expect(TrustedProxy.isPrivateAddress(address)).toBe(false);
  });

  test("judges the address alone, never the configured proxy list", () => {
    TrustedProxy.configure("203.0.113.0/24");
    expect(TrustedProxy.isTrusted("203.0.113.9")).toBe(true);
    expect(TrustedProxy.isPrivateAddress("203.0.113.9")).toBe(false);
    TrustedProxy.configure("none");
    expect(TrustedProxy.isPrivateAddress("10.1.2.3")).toBe(true);
  });
});

describe("TrustedProxy.clientAddressBy", () => {
  afterEach(() => TrustedProxy.reset());
  const chain = headers({ "x-forwarded-for": "198.51.100.7, 203.0.113.9, 10.0.0.3", "x-real-ip": "198.51.100.66" });

  test("reads the words of AKAN_TRUSTED_PROXIES for one answer, and leaves the server's list and verdicts alone", () => {
    TrustedProxy.configure("203.0.113.0/24, 10.0.0.3");
    const general = () => [
      TrustedProxy.clientAddress(chain, "10.0.0.3"),
      TrustedProxy.isTrusted("10.0.0.2"),
      TrustedProxy.isListed("203.0.113.9"),
    ];
    expect(general()).toEqual(["198.51.100.7", false, true]);
    expect(TrustedProxy.clientAddressBy("private", chain, "10.0.0.2")).toBe("203.0.113.9");
    expect(TrustedProxy.clientAddressBy("10.0.0.2", chain, "10.0.0.2")).toBe("10.0.0.3");
    expect(TrustedProxy.clientAddressBy("private, 203.0.113.0/24", chain, "10.0.0.2")).toBe("198.51.100.7");
    expect(TrustedProxy.clientAddressBy("none", chain, "10.0.0.2")).toBe("10.0.0.2");
    expect(TrustedProxy.clientAddressBy("*", chain, "203.0.113.1")).toBe("198.51.100.66");
    expect(general()).toEqual(["198.51.100.7", false, true]);
  });

  test("trusts loopback alone by a list that names nothing, never the ranges an unset AKAN_TRUSTED_PROXIES means", () => {
    for (const proxies of ["", " ", ",", undefined as unknown as string, "office"]) {
      expect(TrustedProxy.clientAddressBy(proxies, chain, "10.0.0.2")).toBe("10.0.0.2");
      expect(TrustedProxy.clientAddressBy(proxies, chain, "::1")).toBe("10.0.0.3");
    }
  });

  test("reads a list once, and names a word it cannot read", () => {
    const { lines, stop } = captureWarnings();
    try {
      for (let call = 0; call < 3; call += 1) TrustedProxy.clientAddressBy("10.0.0.2, ofice", chain, "10.0.0.2");
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('getClientIp({ proxies }) entry "ofice"');
      //? More lists than are kept: each still gives its own answer.
      for (let idx = 0; idx < 200; idx += 1) {
        expect(TrustedProxy.clientAddressBy(`172.20.0.${idx}`, chain, `172.20.0.${idx}`)).toBe("10.0.0.3");
        expect(TrustedProxy.clientAddressBy(`172.20.0.${idx}`, chain, "172.20.1.1")).toBe("172.20.1.1");
      }
    } finally {
      stop();
    }
  });
});
