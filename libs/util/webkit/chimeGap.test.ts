import { describe, expect, test } from "bun:test";
import { ChimeGap } from "./chimeGap";

class MemoryStorage {
  readonly #items = new Map<string, string>();
  async getItem(key: string) {
    return this.#items.get(key) ?? null;
  }
  async setItem(key: string, value: string) {
    this.#items.set(key, value);
  }
}

describe("ChimeGap", () => {
  test("rings once for a burst and again after the gap", async () => {
    let now = 10_000;
    const chime = new ChimeGap(new MemoryStorage(), "rungAt", () => now);
    const rung: boolean[] = [];
    for (let idx = 0; idx < 10; idx += 1) {
      rung.push(await chime.claim());
      now += 100;
    }
    expect(rung.filter(Boolean)).toHaveLength(1);
    now += ChimeGap.ms;
    expect(await chime.claim()).toBe(true);
  });

  test("shares the gap across tabs that share one storage", async () => {
    let now = 10_000;
    const storage = new MemoryStorage();
    const tabA = new ChimeGap(storage, "rungAt", () => now);
    const tabB = new ChimeGap(storage, "rungAt", () => now);
    expect(await tabA.claim()).toBe(true);
    now += 10;
    expect(await tabB.claim()).toBe(false);
    expect(await new ChimeGap(storage, "otherRungAt", () => now).claim()).toBe(true);
  });

  test("recovers when the clock moved back past the last ring", async () => {
    let now = 10_000;
    const chime = new ChimeGap(new MemoryStorage(), "rungAt", () => now);
    expect(await chime.claim()).toBe(true);
    now = 5_000;
    expect(await chime.claim()).toBe(true);
  });
});
