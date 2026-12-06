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
    expect(ServerOrigin.parse("https://Acme.Hub.Example")).toBe("https://acme.hub.example");
    expect(ServerOrigin.parse("https://acme.hub.example/")).toBe("https://acme.hub.example");
    expect(ServerOrigin.parse("http://localhost:8282")).toBe("http://localhost:8282");
    for (const refused of [
      "https://acme.hub.example/api",
      "https://acme.hub.example?ticket=1",
      "https://acme.hub.example#x",
      "https://user@acme.hub.example",
      "wss://acme.hub.example",
      "javascript:alert(1)",
      "acme.hub.example",
      "",
    ])
      expect(ServerOrigin.parse(refused)).toBeNull();
  });

  test("a wildcard stands for exactly one label, on the pattern's scheme and port", () => {
    const pattern = "https://*.hub.example";
    expect(ServerOrigin.matches("https://acme.hub.example", pattern)).toBe(true);
    expect(ServerOrigin.matches("https://a-1.hub.example", pattern)).toBe(true);
    for (const outside of [
      "https://hub.example",
      "https://evil.com.hub.example",
      "https://acme.hub.example.evil.com",
      "https://acmehub.example",
      "https://-acme.hub.example",
      "https://acme.hub.example:8443",
      "http://acme.hub.example",
    ])
      expect(ServerOrigin.matches(outside, pattern)).toBe(false);
    expect(ServerOrigin.matches("https://acme.hub.example:8443", "https://*.hub.example:8443")).toBe(true);
    expect(ServerOrigin.matches("https://hub.example", "https://hub.example")).toBe(true);
    expect(ServerOrigin.matches("https://acme.hub.example", "https://hub.example")).toBe(false);
  });

  test("a pattern is an https origin, its wildcard only as the first label", () => {
    for (const pattern of ["https://hub.example", "https://*.hub.example", "https://*.hub.hub.example:8443"])
      expect(ServerOrigin.isPattern(pattern)).toBe(true);
    for (const pattern of ["http://*.hub.example", "https://*", "https://a.*.hub.example", "https://*hub.example", "*"])
      expect(ServerOrigin.isPattern(pattern)).toBe(false);
    expect(ServerOrigin.matches("https://a.hub.example", "https://a.*.hub.example")).toBe(false);
  });

  test("the allowed list is the page's own, and only an https origin is ever allowed", () => {
    expect(ServerOrigin.isAllowed("https://acme.hub.example")).toBe(false);
    holder.__AKAN_MOBILE_TARGET__ = { name: "staff", allowedServerOrigins: ["https://*.hub.example", 7] };
    expect(ServerOrigin.allowed()).toEqual(["https://*.hub.example"]);
    expect(ServerOrigin.isAllowed("https://acme.hub.example")).toBe(true);
    expect(ServerOrigin.isAllowed("https://acme.other.work")).toBe(false);
    //? A clobbering element or a form's named field is no list.
    holder.__AKAN_MOBILE_TARGET__ = { allowedServerOrigins: { 0: "https://*.hub.example", length: 1 } };
    expect(ServerOrigin.allowed()).toEqual([]);
  });

  test("a kept origin is read back only while the page still allows it", () => {
    const storage = memoryStorage();
    holder.localStorage = storage;
    holder.__AKAN_MOBILE_TARGET__ = { name: "staff", allowedServerOrigins: ["https://*.hub.example"] };
    ServerOrigin.store("portal", "https://acme.hub.example");
    expect(storage.items.get("akan:server-origin:portal")).toBe("https://acme.hub.example");
    expect(ServerOrigin.stored("portal")).toBe("https://acme.hub.example");
    holder.__AKAN_MOBILE_TARGET__ = { name: "staff", allowedServerOrigins: ["https://*.other.work"] };
    expect(ServerOrigin.stored("portal")).toBeNull();
    storage.items.set("akan:server-origin:portal", "https://acme.other.work/path");
    expect(ServerOrigin.stored("portal")).toBeNull();
    ServerOrigin.store("portal", null);
    expect(storage.items.has("akan:server-origin:portal")).toBe(false);
    holder.localStorage = undefined;
    expect(ServerOrigin.stored("portal")).toBeNull();
    expect(() => ServerOrigin.store("portal", "https://acme.hub.example")).not.toThrow();
  });

  test("the home server's key is the key itself; any other carries its origin", () => {
    expect(ServerOrigin.keyOf("akan-jwt:portal", null)).toBe("akan-jwt:portal");
    expect(ServerOrigin.keyOf("akan-jwt:portal", "https://acme.hub.example")).toBe(
      "akan-jwt:portal@https://acme.hub.example",
    );
  });

  test("the switch sits on globalThis, so every copy of the module reads one", async () => {
    expect(ServerOrigin.active).toBeUndefined();
    ServerOrigin.active = "https://acme.hub.example";
    const copyPath = "./serverOrigin.ts?copy=1";
    const copy = (await import(copyPath)) as typeof import("./serverOrigin");
    expect(copy.ServerOrigin.active).toBe("https://acme.hub.example");
  });
});
