import { afterEach, describe, expect, test } from "bun:test";
import { ServerOrigin } from "./serverOrigin";

const holder = globalThis as unknown as {
  __AKAN_MOBILE_TARGET__?: unknown;
  localStorage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  [key: symbol]: unknown;
};
const realStorage = holder.localStorage;

const memoryStorage = () => {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
};

afterEach(() => {
  delete holder.__AKAN_MOBILE_TARGET__;
  delete holder[Symbol.for("akanjs.serverOrigin")];
  holder.localStorage = realStorage;
});

describe("ServerOrigin", () => {
  test("parse takes an origin and nothing more", () => {
    expect(ServerOrigin.parse("https://Acme.Zipr.Work")).toBe("https://acme.zipr.work");
    expect(ServerOrigin.parse("https://acme.zipr.work/")).toBe("https://acme.zipr.work");
    expect(ServerOrigin.parse("http://localhost:8282")).toBe("http://localhost:8282");
    for (const refused of [
      "https://acme.zipr.work/api",
      "https://acme.zipr.work?ticket=1",
      "https://acme.zipr.work#x",
      "https://user@acme.zipr.work",
      "wss://acme.zipr.work",
      "javascript:alert(1)",
      "acme.zipr.work",
      "",
    ])
      expect(ServerOrigin.parse(refused)).toBeNull();
  });

  test("a wildcard stands for exactly one label, on the pattern's scheme and port", () => {
    const pattern = "https://*.zipr.work";
    expect(ServerOrigin.matches("https://acme.zipr.work", pattern)).toBe(true);
    expect(ServerOrigin.matches("https://a-1.zipr.work", pattern)).toBe(true);
    for (const outside of [
      "https://zipr.work",
      "https://evil.com.zipr.work",
      "https://acme.zipr.work.evil.com",
      "https://acmezipr.work",
      "https://-acme.zipr.work",
      "https://acme.zipr.work:8443",
      "http://acme.zipr.work",
    ])
      expect(ServerOrigin.matches(outside, pattern)).toBe(false);
    expect(ServerOrigin.matches("https://acme.zipr.work:8443", "https://*.zipr.work:8443")).toBe(true);
    expect(ServerOrigin.matches("https://zipr.work", "https://zipr.work")).toBe(true);
    expect(ServerOrigin.matches("https://acme.zipr.work", "https://zipr.work")).toBe(false);
  });

  test("a pattern is an https origin, its wildcard only as the first label", () => {
    for (const pattern of ["https://zipr.work", "https://*.zipr.work", "https://*.hub.zipr.work:8443"])
      expect(ServerOrigin.isPattern(pattern)).toBe(true);
    for (const pattern of ["http://*.zipr.work", "https://*", "https://a.*.zipr.work", "https://*zipr.work", "*"])
      expect(ServerOrigin.isPattern(pattern)).toBe(false);
    expect(ServerOrigin.matches("https://a.zipr.work", "https://a.*.zipr.work")).toBe(false);
  });

  test("the allowed list is the page's own, and only an https origin is ever allowed", () => {
    expect(ServerOrigin.isAllowed("https://acme.zipr.work")).toBe(false);
    holder.__AKAN_MOBILE_TARGET__ = { name: "office", allowedServerOrigins: ["https://*.zipr.work", 7] };
    expect(ServerOrigin.allowed()).toEqual(["https://*.zipr.work"]);
    expect(ServerOrigin.isAllowed("https://acme.zipr.work")).toBe(true);
    expect(ServerOrigin.isAllowed("https://acme.other.work")).toBe(false);
    //? A clobbering element or a form's named field is no list.
    holder.__AKAN_MOBILE_TARGET__ = { allowedServerOrigins: { 0: "https://*.zipr.work", length: 1 } };
    expect(ServerOrigin.allowed()).toEqual([]);
  });

  test("a kept origin is read back only while the page still allows it", () => {
    const storage = memoryStorage();
    holder.localStorage = storage;
    holder.__AKAN_MOBILE_TARGET__ = { name: "office", allowedServerOrigins: ["https://*.zipr.work"] };
    ServerOrigin.store("zipr", "https://acme.zipr.work");
    expect(storage.items.get("akan:server-origin:zipr")).toBe("https://acme.zipr.work");
    expect(ServerOrigin.stored("zipr")).toBe("https://acme.zipr.work");
    holder.__AKAN_MOBILE_TARGET__ = { name: "office", allowedServerOrigins: ["https://*.other.work"] };
    expect(ServerOrigin.stored("zipr")).toBeNull();
    storage.items.set("akan:server-origin:zipr", "https://acme.other.work/path");
    expect(ServerOrigin.stored("zipr")).toBeNull();
    ServerOrigin.store("zipr", null);
    expect(storage.items.has("akan:server-origin:zipr")).toBe(false);
    holder.localStorage = undefined;
    expect(ServerOrigin.stored("zipr")).toBeNull();
    expect(() => ServerOrigin.store("zipr", "https://acme.zipr.work")).not.toThrow();
  });

  test("the home server's key is the key itself; any other carries its origin", () => {
    expect(ServerOrigin.keyOf("akan-jwt:zipr", null)).toBe("akan-jwt:zipr");
    expect(ServerOrigin.keyOf("akan-jwt:zipr", "https://acme.zipr.work")).toBe("akan-jwt:zipr@https://acme.zipr.work");
  });

  test("the switch sits on globalThis, so every copy of the module reads one", async () => {
    expect(ServerOrigin.active).toBeUndefined();
    ServerOrigin.active = "https://acme.zipr.work";
    const copyPath = "./serverOrigin.ts?copy=1";
    const copy = (await import(copyPath)) as typeof import("./serverOrigin");
    expect(copy.ServerOrigin.active).toBe("https://acme.zipr.work");
  });
});
