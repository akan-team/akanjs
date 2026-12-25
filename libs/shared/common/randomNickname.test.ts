import { describe, expect, test } from "bun:test";

import { RandomNickname } from "./randomNickname";

describe("RandomNickname", () => {
  test("joins an adjective and an animal, short enough to take a number suffix within 20 characters", () => {
    for (const roll of [0, 0.25, 0.5, 0.75, 0.999999]) {
      const nickname = RandomNickname.of(() => roll);
      expect(nickname).toMatch(/^[A-Z][a-z]+[A-Z][a-z]+$/);
      expect(nickname.length).toBeLessThanOrEqual(17);
    }
  });

  test("draws both words from the random source", () => {
    expect(RandomNickname.of(() => 0)).toBe("BoldBadger");
    expect(RandomNickname.of(() => 0.999999)).toBe("WittyWhale");
  });
});
