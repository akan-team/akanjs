import { describe, expect, test } from "bun:test";
import { TtlLru } from "./ttlLru";

describe("TtlLru", () => {
  test("drops an entry once its expiry has passed", () => {
    const cache = new TtlLru<string>(10);
    cache.set("a", "x", 100);
    expect(cache.get("a", 99)).toBe("x");
    expect(cache.get("a", 100)).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  test("evicts the least recently used entry, a get refreshing recency", () => {
    const cache = new TtlLru<number>(2);
    cache.set("a", 1, 1_000);
    cache.set("b", 2, 1_000);
    expect(cache.get("a", 0)).toBe(1);
    cache.set("c", 3, 1_000);
    expect(cache.get("b", 0)).toBeUndefined();
    expect(cache.get("a", 0)).toBe(1);
    expect(cache.get("c", 0)).toBe(3);
    expect(cache.size).toBe(2);
  });

  test("treats a max below 1 as 1", () => {
    const cache = new TtlLru<number>(0);
    cache.set("a", 1, 1_000);
    cache.set("b", 2, 1_000);
    expect(cache.size).toBe(1);
    expect(cache.get("b", 0)).toBe(2);
  });

  test("forgets one key or the keys a predicate matches", () => {
    const cache = new TtlLru<number>(10);
    cache.set("a", 1, 1_000);
    cache.set("b", 2, 1_000);
    cache.set("c", 3, 1_000);
    cache.forget("a");
    expect(cache.get("a", 0)).toBeUndefined();
    cache.forgetWhere((value, key) => value === 2 || key === "zzz");
    expect(cache.size).toBe(1);
    expect(cache.get("c", 0)).toBe(3);
  });

  test("clears every entry", () => {
    const cache = new TtlLru<number>(10);
    cache.set("a", 1, 1_000);
    cache.set("b", 2, 1_000);
    cache.clear();
    expect(cache.size).toBe(0);
  });
});
