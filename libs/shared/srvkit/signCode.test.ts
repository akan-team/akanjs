import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import type { CacheDatabase } from "akanjs/document";

import { SignCode } from "./signCode";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const codesOf = (serverSecret = "server-secret-a") => {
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
  return { codes: new SignCode(cache as unknown as CacheDatabase, serverSecret), store };
};

describe("SignCode phone codes", () => {
  const phone = "010-0000-0000";
  const purpose = "signinWithSignToken";

  test("counts no guess while no code is live", async () => {
    const { codes } = codesOf();
    for (let missNum = 0; missNum < SignCode.maxDailyCodeMisses * 2; missNum++)
      expect(await codes.isPhoneCodeValid("u1", phone, purpose, "000000")).toBe(false);
    await codes.registerPhoneCode("u1", phone, purpose, "123456");
    expect(await codes.isPhoneCodeValid("u1", phone, purpose, "123456")).toBe(true);
  });

  test("guesses sent together get no more tries than one after another", async () => {
    const { codes, store } = codesOf();
    await codes.registerPhoneCode("u1", phone, purpose, "000500");
    const answers = await Promise.all(
      Array.from({ length: 1_000 }, (_, value) =>
        codes.isPhoneCodeValid("u1", phone, purpose, String(value).padStart(6, "0")),
      ),
    );
    expect(answers.some(Boolean)).toBe(false);
    expect(store.get("codeFails:u1")).toBe(SignCode.maxCodeTries);
  });

  test("a right code sent twice at once is accepted once", async () => {
    const { codes } = codesOf();
    await codes.registerPhoneCode("u1", phone, purpose, "123456");
    const answers = await Promise.all([1, 2, 3].map(() => codes.isPhoneCodeValid("u1", phone, purpose, "123456")));
    expect(answers.filter(Boolean)).toHaveLength(1);
  });

  test("drops a code after its tries, even when the last one is right", async () => {
    const { codes } = codesOf();
    await codes.registerPhoneCode("u1", phone, purpose, "123456");
    for (let missNum = 0; missNum < SignCode.maxCodeTries; missNum++)
      expect(await codes.isPhoneCodeValid("u1", phone, purpose, "000000")).toBe(false);
    expect(await codes.isPhoneCodeValid("u1", phone, purpose, "123456")).toBe(false);
    await codes.registerPhoneCode("u1", phone, purpose, "654321");
    expect(await codes.isPhoneCodeValid("u1", phone, purpose, "654321")).toBe(true);
  });

  test("refuses every code for the day once the misses over fresh codes reach the cap", async () => {
    const { codes } = codesOf();
    const codeNum = SignCode.maxDailyCodeMisses / SignCode.maxCodeTries;
    for (let codeIdx = 0; codeIdx < codeNum; codeIdx++) {
      await codes.registerPhoneCode("u1", phone, purpose, "123456");
      for (let missNum = 0; missNum < SignCode.maxCodeTries; missNum++)
        await codes.isPhoneCodeValid("u1", phone, purpose, "000000");
    }
    await codes.registerPhoneCode("u1", phone, purpose, "123456");
    await expect(codes.isPhoneCodeValid("u1", phone, purpose, "123456")).rejects.toThrow(/tooManyCodeFailures/);
    await codes.registerPhoneCode("u2", phone, purpose, "123456");
    expect(await codes.isPhoneCodeValid("u2", phone, purpose, "123456")).toBe(true);
  });

  test("a wrong code counts one miss and a code for another number never verifies", async () => {
    const { codes, store } = codesOf();
    await codes.registerPhoneCode("u1", phone, purpose, "123456");
    expect(await codes.isPhoneCodeValid("u1", phone, purpose, "123457")).toBe(false);
    expect(await codes.isPhoneCodeValid("u1", "010-0000-0001", purpose, "123456")).toBe(false);
    expect(store.get("codeFails:u1")).toBe(2);
    expect(await codes.isPhoneCodeValid("u1", phone, purpose, "123456")).toBe(true);
    expect(store.get("codeFails:u1")).toBeUndefined();
  });

  test("the stored value is matched by no unkeyed hash of any six-digit code", async () => {
    const { codes, store } = codesOf();
    await codes.registerPhoneCode("u1", phone, purpose, "123456");
    const stored = store.get(`phoneCode:u1:${purpose}`);
    if (typeof stored !== "string") throw new Error("no phone code was stored");
    expect(stored).not.toContain(phone);
    for (let value = 0; value < 1_000_000; value++) {
      const code = String(value).padStart(6, "0");
      if (sha256(code) === stored || sha256(JSON.stringify(["phoneCode", `u1:${purpose}`, phone, code])) === stored)
        throw new Error(`code ${code} matched without the key`);
    }
  });

  test("the same code under another server secret stores another value and does not verify", async () => {
    const first = codesOf("server-secret-a");
    const second = codesOf("server-secret-b");
    await first.codes.registerPhoneCode("u1", phone, purpose, "123456");
    await second.codes.registerPhoneCode("u1", phone, purpose, "123456");
    const firstStored = first.store.get(`phoneCode:u1:${purpose}`);
    expect(firstStored).not.toBe(second.store.get(`phoneCode:u1:${purpose}`));
    second.store.set(`phoneCode:u1:${purpose}`, firstStored);
    expect(await second.codes.isPhoneCodeValid("u1", phone, purpose, "123456")).toBe(false);
  });

  test("a code stored by the build before the HMAC answers as wrong, counts nothing, and a fresh one verifies", async () => {
    const { codes, store } = codesOf();
    store.set(`phoneCode:u1:${purpose}`, `${phone}:${sha256("123456")}`);
    expect(await codes.isPhoneCodeValid("u1", phone, purpose, "123456")).toBe(false);
    expect(store.get(`codeTries:phoneCode:u1:${purpose}`)).toBeUndefined();
    expect(store.get("codeFails:u1")).toBeUndefined();
    await codes.registerPhoneCode("u1", phone, purpose, "123456");
    expect(await codes.isPhoneCodeValid("u1", phone, purpose, "123456")).toBe(true);
  });
});

describe("SignCode email codes", () => {
  const accountId = "ann@client.example.com";

  test("stores a keyed digest, verifies the right code once, and keeps each purpose apart", async () => {
    const { codes, store } = codesOf();
    await codes.registerEmailCode("u1", accountId, "123456");
    await codes.registerEmailCode("u1", accountId, "654321", "address");
    const stored = store.get("emailCode:u1");
    expect(stored).not.toBe(`${accountId}:${sha256("123456")}`);
    expect(stored).not.toBe(sha256("123456"));
    expect(String(stored)).not.toContain(accountId);
    expect(await codes.isEmailCodeValid("u1", accountId, "654321")).toBe(false);
    expect(await codes.isEmailCodeValid("u1", accountId, "123456")).toBe(true);
    expect(await codes.isEmailCodeValid("u1", accountId, "123456")).toBe(false);
    expect(await codes.isEmailCodeValid("u1", accountId, "654321", "address")).toBe(true);
  });

  test("a code mailed by the build before the HMAC answers as wrong", async () => {
    const { codes, store } = codesOf();
    store.set("emailCode:u1", `${accountId}:${sha256("123456")}`);
    expect(await codes.isEmailCodeValid("u1", accountId, "123456")).toBe(false);
    expect(store.get("codeFails:u1")).toBeUndefined();
  });
});

describe("SignCode mails sent to one mailbox", () => {
  const sendAll = async (codes: SignCode, spellings: string[]) =>
    (await Promise.allSettled(spellings.map((spelling) => codes.countEmailSend(spelling)))).filter(
      ({ status }) => status === "fulfilled",
    ).length;

  test("counts every spelling of the mailbox together", async () => {
    const { codes } = codesOf();
    const spellings = ["ann.lee@gmail.com", "annlee@gmail.com", "Ann.Lee@googlemail.com", "a.nnlee@gmail.com"];
    for (const spelling of [...spellings, "annlee+1@gmail.com"]) await codes.countEmailSend(spelling);
    await expect(codes.countEmailSend("annlee+2@gmail.com")).rejects.toThrow("user.error.tooManyEmailCodes");
    await codes.countEmailSend("annlee@gmail.com", "emailCodeResets");
    await codes.countEmailSend("bob@gmail.com");
  });

  test("lets five of the requests that arrive at once through", async () => {
    const { codes } = codesOf();
    expect(await sendAll(codes, Array<string>(40).fill("ann@client.example.com"))).toBe(5);
  });
});

describe("SignCode limits an app sets", () => {
  const ip = "203.0.113.9";
  afterEach(() => SignCode.setLimits(SignCode.defaultLimits));
  const missOn = async (codes: SignCode, userId: string, from: string) => {
    await codes.registerEmailCode(userId, `${userId}@example.com`, "123456");
    return await codes.isEmailCodeValid(userId, `${userId}@example.com`, "000000", "accountId", from);
  };

  test("stop one address that guesses at many accounts, and nobody else", async () => {
    SignCode.setLimits({ dailyCallerMisses: 3 });
    const { codes } = codesOf();
    for (const userId of ["u1", "u2", "u3"]) expect(await missOn(codes, userId, ip)).toBe(false);
    await expect(missOn(codes, "u4", ip)).rejects.toThrow("user.error.tooManyCodeFailures");
    expect(await codes.isEmailCodeValid("u4", "u4@example.com", "123456", "accountId", "198.51.100.7")).toBe(true);
  });

  test("count no address unless the app asks, and take the app's number of mails and misses", async () => {
    const { codes } = codesOf();
    for (let num = 0; num < 200; num++) expect(await missOn(codes, `u${num}`, ip)).toBe(false);
    SignCode.setLimits({ hourlyMails: 1, dailyMisses: 1 });
    await codes.countEmailSend("ann@example.com");
    await expect(codes.countEmailSend("ann@example.com")).rejects.toThrow("user.error.tooManyEmailCodes");
    await expect(missOn(codes, "u1", ip)).rejects.toThrow("user.error.tooManyCodeFailures");
  });

  test("sign-ups to one mail domain stop at the app's hourly cap, a refused one not counted, and shared providers have none", async () => {
    const { codes, store } = codesOf();
    for (let signupNum = 0; signupNum < 5; signupNum++) await codes.assertDomainSignup("a@firm.example");
    expect([...store.keys()]).toEqual([]);
    SignCode.setLimits({ hourlyDomainSignups: { max: 2, sharedDomains: ["gmail.com"] } });
    await codes.assertDomainSignup("a@firm.example");
    await codes.assertDomainSignup("b@FIRM.example");
    for (let tryNum = 0; tryNum < 2; tryNum++)
      await expect(codes.assertDomainSignup("c@firm.example")).rejects.toThrow(/tooManyDomainSignups/);
    expect([...store.values()]).toEqual([2]);
    await codes.assertDomainSignup("c@other.example");
    for (const name of ["a", "b", "c"]) await codes.assertDomainSignup(`${name}@gmail.com`);
  });
});
