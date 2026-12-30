import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { enclosedCallContract } from "../../common/enclosedCall";
import { CrossSiteGuard } from "../../signal/CrossSiteGuard";
import { EnclosedCall } from "./enclosedCall";

const callAt = (address: string, method = "POST") =>
  EnclosedCall.hostedCallOf(new Request(`https://host.test${address}`, { method }), "/apps");

describe("a call of an app that another server hosts", () => {
  beforeEach(() => CrossSiteGuard.configure({ enclosedCalls: true }));
  afterEach(() => CrossSiteGuard.reset());

  test.each([
    ["/apps/shop/api", "/room/7"],
    ["/apps/shop/~pass/api", "/room/7"],
    ["/apps/shop/api", "/api/room/7"],
    ["/apps/shop/api", "/api/api/room/7"],
  ])("has the one address its page asks for it at, %s for %s", (base, endpoint) => {
    const pathname = `${base}${endpoint}`;
    const cuts = [...pathname.matchAll(/\//g)].map(({ index }) => pathname.slice(0, index));
    const addresses = cuts.map((cut) => enclosedCallContract.addressOf(cut, "GET", pathname));
    expect(addresses.filter((address) => callAt(address))).toEqual([
      enclosedCallContract.addressOf(base, "GET", pathname),
    ]);
    expect(callAt(enclosedCallContract.addressOf(base, "GET", pathname))).toEqual({ method: "GET", pathname });
  });

  test("is one only as a POST, and only where the host was told to take them", () => {
    const address = "/apps/shop/api/_akan/call/GET/room/7";
    expect(callAt(address, "GET")).toBeNull();
    expect(callAt("/apps/shop/api/room/7")).toBeNull();
    CrossSiteGuard.reset();
    expect(callAt(address)).toBeNull();
  });
});
