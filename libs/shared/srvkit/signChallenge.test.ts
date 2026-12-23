import { describe, expect, test } from "bun:test";
import type { CacheDatabase } from "akanjs/document";

import { SignChallenge } from "./signChallenge";

const challengeOf = () => {
  const store = new Map<string, unknown>();
  const keyOf = (topic: string, key: string) => `${topic}:${key}`;
  const cache = {
    get: async (topic: string, key: string) => store.get(keyOf(topic, key)),
    set: async (topic: string, key: string, value: unknown) => {
      store.set(keyOf(topic, key), value);
    },
    delete: async (topic: string, key: string) => {
      store.delete(keyOf(topic, key));
    },
    getDel: async (topic: string, key: string) => {
      const value = store.get(keyOf(topic, key));
      store.delete(keyOf(topic, key));
      return value;
    },
    incr: async (topic: string, key: string, by = 1) => {
      const sum = Number(store.get(keyOf(topic, key)) ?? 0) + by;
      store.set(keyOf(topic, key), sum);
      return sum;
    },
  };
  return new SignChallenge(cache as unknown as CacheDatabase);
};

describe("SignChallenge sign-in tries", () => {
  const accountId = "a@b.test";
  const miss = async (challenge: SignChallenge, ip: string) => {
    const signinTry = await challenge.takeSigninTry(accountId, ip);
    if (!signinTry.lock) challenge.failSignin(signinTry);
    return !signinTry.lock;
  };

  test("count an IPv6 network as one caller, so it locks out itself and not the account", async () => {
    const challenge = challengeOf();
    for (let num = 0; num < SignChallenge.maxSigninFails; num++) await miss(challenge, `2001:db8:1:2::${num + 1}`);

    expect((await challenge.takeSigninTry(accountId, "2001:db8:1:2::ffff")).lock).toBe("caller");
    expect((await challenge.takeSigninTry(accountId, "2001:db8:1:3::1")).lock).toBeNull();
  });

  test("sent together get no more than one after another, from one address or many", async () => {
    const challenge = challengeOf();
    const fromOne = await Promise.all(Array.from({ length: 100 }, () => miss(challenge, "203.0.113.9")));
    expect(fromOne.filter(Boolean)).toHaveLength(SignChallenge.maxSigninFails);

    const fromMany = await Promise.all(Array.from({ length: 100 }, (_, num) => miss(challenge, `198.51.100.${num}`)));
    expect(fromMany.filter(Boolean)).toHaveLength(SignChallenge.maxAccountSigninFails - SignChallenge.maxSigninFails);
  });

  test("a right password counts nothing, however often it is used", async () => {
    const challenge = challengeOf();
    for (let num = 0; num < SignChallenge.maxAccountSigninFails * 2; num++) {
      const signinTry = await challenge.takeSigninTry(accountId, "203.0.113.9");
      expect(signinTry.lock).toBeNull();
      await challenge.clearSigninFailures(signinTry);
    }
  });
});

describe("SignChallenge mailed password", () => {
  test("sent twice at once is accepted once", async () => {
    const challenge = challengeOf();
    await challenge.setResetPassword("u1", "mailed-password");
    const answers = await Promise.all([1, 2].map(() => challenge.consumeResetPassword("u1", "mailed-password")));
    expect(answers.filter(Boolean)).toHaveLength(1);
  });
});
