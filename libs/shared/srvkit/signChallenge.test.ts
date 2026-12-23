import { describe, expect, test } from "bun:test";
import type { CacheDatabase } from "akanjs/document";

import { SignChallenge } from "./signChallenge";

const challengeOf = () => {
  const store = new Map<string, unknown>();
  const keyOf = (topic: string, key: string) => `${topic}:${key}`;
  const cache = {
    get: async (topic: string, key: string) => store.get(keyOf(topic, key)),
    delete: async (topic: string, key: string) => {
      store.delete(keyOf(topic, key));
    },
    incr: async (topic: string, key: string, by = 1) => {
      const sum = Number(store.get(keyOf(topic, key)) ?? 0) + by;
      store.set(keyOf(topic, key), sum);
      return sum;
    },
  };
  return new SignChallenge(cache as unknown as CacheDatabase);
};

describe("SignChallenge sign-in misses", () => {
  test("count an IPv6 network as one caller, so it locks out itself and not the account", async () => {
    const challenge = challengeOf();
    for (let miss = 0; miss < SignChallenge.maxSigninFails; miss++)
      await challenge.failSignin("a@b.test", `2001:db8:1:2::${miss + 1}`);

    expect(await challenge.isSigninLocked("a@b.test", "2001:db8:1:2::ffff")).toBe(true);
    expect(await challenge.isSigninLocked("a@b.test", "2001:db8:1:3::1")).toBe(false);
  });
});
