import { afterEach, describe, expect, test } from "bun:test";
import { createHmac, hkdfSync } from "node:crypto";
import { hashToken } from "@libs/util/srvkit";
import { type Dayjs, dayjs } from "akanjs/base";
import type { CacheDatabase } from "akanjs/document";

import { SignChallenge } from "./signChallenge";

const challengeOf = () => {
  const store = new Map<string, unknown>();
  const endsAt = new Map<string, Dayjs | undefined>();
  const keyOf = (topic: string, key: string) => `${topic}:${key}`;
  const cache = {
    get: async (topic: string, key: string) => store.get(keyOf(topic, key)),
    set: async (topic: string, key: string, value: unknown, { expireAt }: { expireAt?: Dayjs } = {}) => {
      store.set(keyOf(topic, key), value);
      endsAt.set(keyOf(topic, key), expireAt);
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
  return Object.assign(new SignChallenge(cache as unknown as CacheDatabase), { store, endsAt });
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

  test("whose mail nobody confirmed opens the account too, beside the one of an earlier mail and never after it", async () => {
    for (const used of ["earlier-password", "unconfirmed-password"]) {
      const challenge = challengeOf();
      await challenge.setResetPassword("u1", "earlier-password");
      await challenge.setUnconfirmedResetPassword("u1", "unconfirmed-password");
      expect(await challenge.consumeResetPassword("u1", "guessed-password")).toBe(false);
      expect(await challenge.consumeResetPassword("u1", used)).toBe(true);
      expect(await challenge.consumeResetPassword("u1", "earlier-password")).toBe(false);
      expect(await challenge.consumeResetPassword("u1", "unconfirmed-password")).toBe(false);
    }
  });
});

describe("SignChallenge departures", () => {
  const phone = "010-1234-5678";
  const refused = "user.error.resignupNotAvailable";
  afterEach(() => SignChallenge.configureLeaveRecord({ hashKey: null, days: 365 }));

  test("keep no hash that trying every phone number reverses, and still hold the number back", async () => {
    SignChallenge.configureLeaveRecord({ hashKey: "server-secret", days: 365 });
    const challenge = challengeOf();
    await challenge.recordLeave([phone]);
    expect([...challenge.store.keys()]).toHaveLength(1);
    expect(challenge.store.has(`leftAt:${hashToken(phone)}`)).toBe(false);
    await expect(challenge.assertResignable(phone, 30)).rejects.toThrow(refused);
    await expect(challenge.assertResignable("010-1234-5679", 30)).resolves.toBeUndefined();
  });

  test("recorded before there was a key are still held back", async () => {
    const challenge = challengeOf();
    challenge.store.set(`leftAt:${hashToken("Ann@example.com")}`, dayjs().subtract(3, "day").valueOf());
    SignChallenge.configureLeaveRecord({ hashKey: "server-secret", days: 365 });
    await expect(challenge.assertResignable("Ann@example.com", 30)).rejects.toThrow(refused);
    await expect(challenge.assertResignable("Ann@example.com", 2)).resolves.toBeUndefined();
  });

  test("written under another name of the key, or as the address was typed, are still held back, and written anew", async () => {
    const key = Buffer.from(hkdfSync("sha256", "server-secret", "", "signChallenge/leftAt", 32));
    const typed = "Ann.Lee@example.com";
    const before = dayjs().subtract(3, "day").valueOf();
    const keyedOf = (text: string) => createHmac("sha256", key).update(text).digest("hex");
    SignChallenge.configureLeaveRecord({ hashKey: "server-secret", days: 365 });
    for (const [written, returning] of [
      [keyedOf(typed), typed],
      [keyedOf("ann.lee@example.com"), "Ann.Lee+2@example.com"],
      [keyedOf(phone), phone],
      [hashToken(typed), typed],
      [hashToken("ann.lee@example.com"), "Ann.Lee+2@example.com"],
    ] as const) {
      const challenge = challengeOf();
      challenge.store.set(`leftAt:${written}`, before);
      await expect(challenge.assertResignable(returning, 30)).rejects.toThrow(refused);
      await expect(challenge.assertResignable(returning, 2)).resolves.toBeUndefined();
      await challenge.recordLeave([returning]);
      expect(challenge.store.size).toBe(2);
      expect(challenge.store.get(`leftAt:${written}`)).toBe(before);
    }
  });

  test("are shortened or forgotten under every name they were written under", async () => {
    const key = Buffer.from(hkdfSync("sha256", "server-secret", "", "signChallenge/leftAt", 32));
    const olderHash = createHmac("sha256", key).update(phone).digest("hex");
    SignChallenge.configureLeaveRecord({ hashKey: "server-secret", days: 365 });
    const challenge = challengeOf();
    challenge.store.set(`leftAt:${olderHash}`, dayjs().subtract(100, "day").valueOf());
    await challenge.recordLeave([phone], dayjs().subtract(10, "day"));
    await challenge.trimLeaveRecord([phone], 90);
    expect(challenge.store.has(`leftAt:${olderHash}`)).toBe(false);
    await expect(challenge.assertResignable(phone, 300)).rejects.toThrow(refused);
    const [endsAt] = challenge.endsAt.values();
    expect(endsAt?.diff(dayjs(), "day")).toBeWithin(79, 81);
    await challenge.trimLeaveRecord([phone], 0);
    expect(challenge.store.size).toBe(0);
    await expect(challenge.assertResignable(phone, 300)).resolves.toBeUndefined();
  });

  test("hold a mailbox back under each of its addresses", async () => {
    const challenge = challengeOf();
    await challenge.recordLeave(["ann@example.com"]);
    for (const address of ["Ann@example.com", "ann+2@example.com"])
      await expect(challenge.assertResignable(address, 30)).rejects.toThrow(refused);
  });

  test("are remembered for the days the app names, and not at all for none", async () => {
    const challenge = challengeOf();
    SignChallenge.configureLeaveRecord({ hashKey: null, days: 30 });
    await challenge.recordLeave([phone]);
    const [endsAt] = challenge.endsAt.values();
    expect(endsAt?.diff(dayjs(), "hour")).toBeWithin(30 * 24 - 1, 30 * 24 + 1);
    SignChallenge.configureLeaveRecord({ hashKey: null, days: 0 });
    await challenge.recordLeave(["010-9999-9999"]);
    expect(challenge.store.size).toBe(1);
  });
});
