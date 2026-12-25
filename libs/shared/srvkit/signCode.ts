import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { foldAccountId, spellPhone } from "@libs/shared/common";
import { hashToken } from "@libs/util/srvkit";
import { dayjs } from "akanjs/base";
import { addressBlockOf } from "akanjs/common";
import type { CacheDatabase } from "akanjs/document";

import { Err } from "../lib/dict";

export type EmailCodePurpose = "accountId" | "address";

export interface SignCodeLimits {
  dailyMisses: number; // wrong codes for one account
  dailyCallerMisses: number | null; // wrong codes from one address, whichever accounts they were for; null counts none
  hourlyMails: number; // code mails to one mailbox
  dailyTexts: number; // code texts to one phone
  hourlyDomainSignups: { max: number; sharedDomains: readonly string[] } | null; // sign-up codes to one mail domain; the shared ones hold everybody's mailboxes and are not counted
}

//? A bare hash of six digits is reversed from a copied cache in a million tries, so the digest is keyed (JWT secret).
export class SignCode {
  static readonly maxCodeTries = 5;
  static readonly maxDailyCodeMisses = 50;
  static readonly #keyLabel = "akan-shared-sign-code-hmac-v1";
  static readonly defaultLimits: SignCodeLimits = {
    dailyMisses: SignCode.maxDailyCodeMisses,
    dailyCallerMisses: null,
    hourlyMails: 5,
    dailyTexts: 10,
    hourlyDomainSignups: null,
  };
  static #limits = SignCode.defaultLimits;
  /** What `limits` leaves out stays as it was, so an app's `lib/option.ts` and `signup.codeLimits` may each name some. */
  static setLimits(limits: Partial<SignCodeLimits>) {
    SignCode.#limits = { ...SignCode.#limits, ...limits };
  }
  static get limits() {
    return SignCode.#limits;
  }
  readonly #cache: CacheDatabase;
  readonly #key: Buffer;
  constructor(cache: CacheDatabase, serverSecret: string) {
    this.#cache = cache;
    this.#key = Buffer.from(hkdfSync("sha256", serverSecret, "", SignCode.#keyLabel, 32));
  }
  // One live code per account and purpose: a new request replaces the old one instead of adding a second guess.
  async registerPhoneCode(userId: string, phone: string, purpose: string, phoneCode: string) {
    const slot = `${userId}:${purpose}`;
    await this.#cache.set("phoneCode", slot, this.#digestOf("phoneCode", slot, spellPhone(phone), phoneCode), {
      expireAt: dayjs().add(3, "minute"),
    });
    await this.#cache.delete("codeTries", `phoneCode:${slot}`);
  }
  async isPhoneCodeValid(userId: string, phone: string, purpose: string, phoneCode: string, ip: string | null = null) {
    const slot = `${userId}:${purpose}`;
    const answer = this.#digestOf("phoneCode", slot, spellPhone(phone), phoneCode);
    return await this.#checkCode("phoneCode", slot, userId, answer, ip);
  }
  async countEmailSend(accountId: string, topic: "emailCodeSends" | "emailCodeResets" = "emailCodeSends") {
    const expireAt = dayjs().add(1, "hour");
    const sendNum = await this.#cache.incr(topic, foldAccountId(accountId), 1, { expireAt });
    if (sendNum > SignCode.limits.hourlyMails) throw new Err("user.error.tooManyEmailCodes");
  }
  async registerEmailCode(
    userId: string,
    accountId: string,
    emailCode: string,
    purpose: EmailCodePurpose = "accountId",
  ) {
    const slot = SignCode.#emailCodeSlotOf(userId, purpose);
    await this.#cache.set("emailCode", slot, this.#digestOf("emailCode", slot, accountId, emailCode), {
      expireAt: dayjs().add(10, "minute"),
    });
    await this.#cache.delete("codeTries", `emailCode:${slot}`);
  }
  //? Sign-up alone: a stranger who types a company's addresses must not use up its members' resets.
  async assertDomainSignup(accountId: string) {
    const { hourlyDomainSignups } = SignCode.limits;
    const domain = accountId.split("@")[1]?.toLowerCase() ?? "";
    if (!hourlyDomainSignups || hourlyDomainSignups.sharedDomains.includes(domain)) return;
    const hour = Math.floor(Date.now() / 3_600_000);
    const expireAt = dayjs((hour + 2) * 3_600_000);
    const sendNum = await this.#cache.incr("emailCodeDomainSignups", `${domain}:${hour}`, 1, { expireAt });
    if (sendNum <= hourlyDomainSignups.max) return;
    await this.#cache.incr("emailCodeDomainSignups", `${domain}:${hour}`, -1, { expireAt });
    throw new Err("user.error.tooManyDomainSignups");
  }
  async isEmailCodeValid(
    userId: string,
    accountId: string,
    emailCode: string,
    purpose: EmailCodePurpose = "accountId",
    ip: string | null = null,
  ) {
    const slot = SignCode.#emailCodeSlotOf(userId, purpose);
    const answer = this.#digestOf("emailCode", slot, accountId, emailCode);
    return await this.#checkCode("emailCode", slot, slot, answer, ip);
  }
  //? Security: a guess counts only against a live code, so nobody locks a user out without making the server send codes.
  //? It is counted before it is compared, or guesses sent together would all read the count from before them.
  //? An account's count alone lets one caller spend a few guesses on each of many accounts, so a caller may have its own.
  async #checkCode(topic: "phoneCode" | "emailCode", slot: string, missKey: string, answer: string, ip: string | null) {
    const { dailyMisses, dailyCallerMisses } = SignCode.limits;
    const callerKey = dailyCallerMisses !== null && ip ? hashToken(addressBlockOf(ip)) : null;
    const misses = Number((await this.#cache.get<number>("codeFails", missKey)) ?? 0);
    const callerMisses = callerKey ? Number((await this.#cache.get<number>("codeCallerFails", callerKey)) ?? 0) : 0;
    if (misses >= dailyMisses || (dailyCallerMisses !== null && callerMisses >= dailyCallerMisses))
      throw new Err("user.error.tooManyCodeFailures");
    const stored = await this.#cache.get<string>(topic, slot);
    //? A pre-HMAC `<holder>:<sha256>` value is longer than a digest: answered as a wrong code, left uncounted.
    if (typeof stored !== "string" || stored.length !== answer.length) return false;
    const tryKey = `${topic}:${slot}`;
    const tries = await this.#cache.incr("codeTries", tryKey, 1, { expireAt: dayjs().add(10, "minute") });
    if (tries > SignCode.maxCodeTries) {
      await this.#cache.delete(topic, slot);
      return false;
    }
    if (!timingSafeEqual(Buffer.from(stored), Buffer.from(answer))) {
      const expireAt = dayjs().add(1, "day");
      await this.#cache.incr("codeFails", missKey, 1, { expireAt });
      if (callerKey) await this.#cache.incr("codeCallerFails", callerKey, 1, { expireAt });
      if (tries === SignCode.maxCodeTries) await this.#cache.delete(topic, slot);
      return false;
    }
    //? Taken as it is accepted, so of two right answers sent together one is.
    if ((await this.#cache.getDel<string>(topic, slot)) !== stored) return false;
    await Promise.all([this.#cache.delete("codeTries", tryKey), this.#cache.delete("codeFails", missKey)]);
    return true;
  }
  #digestOf(topic: "phoneCode" | "emailCode", slot: string, holder: string, code: string) {
    return createHmac("sha256", this.#key)
      .update(JSON.stringify([topic, slot, holder, code]))
      .digest("hex");
  }
  //? Names both the code and its miss counter. The sign-up and reset key stays bare, shared with phone codes as before, so
  //? a public reset check cannot spend the verify flow's misses.
  static #emailCodeSlotOf(userId: string, purpose: EmailCodePurpose) {
    return purpose === "accountId" ? userId : `${userId}:${purpose}`;
  }
}
