import { createHmac, hkdfSync } from "node:crypto";
import { foldAccountId, spellAccountId } from "@libs/shared/common";
import { createOpaqueToken, hashToken } from "@libs/util/srvkit";
import { dayjs } from "akanjs/base";
import { addressBlockOf } from "akanjs/common";
import type { CacheDatabase } from "akanjs/document";

import { Err } from "../lib/dict";
import { hashPassword, isPasswordMatch } from "./bcrypt";
import { emitSecuritySignal } from "./securitySignalHook";

export type SignTokenPurpose = "signin" | "password";

export interface SigninTry {
  accountId: string;
  ip: string | null;
  callerTries: number;
  accountTries: number;
  lock: "caller" | "account" | null;
}

export interface LeaveRecordPolicy {
  hashKey: string | null;
  days: number;
}

export class SignChallenge {
  static readonly maxSigninFails = 10;
  static readonly maxAccountSigninFails = 50;
  readonly #cache: CacheDatabase;
  readonly #subject: "user" | "admin";
  constructor(cache: CacheDatabase, subject: "user" | "admin" = "user") {
    this.#cache = cache;
    this.#subject = subject;
  }
  // Only the hash is kept and the first use consumes it; a sign-in token and a password token never stand in for each other.
  async setSignToken(userId: string, purpose: SignTokenPurpose, expireAt = dayjs().add(10, "minute")) {
    const signToken = createOpaqueToken();
    await this.#cache.set(`${purpose}Token`, hashToken(signToken), userId, { expireAt });
    return signToken;
  }
  async consumeSignToken(purpose: SignTokenPurpose, signToken: string) {
    return (await this.#cache.getDel<string>(`${purpose}Token`, hashToken(signToken))) ?? null;
  }
  // A fixed window per key; the count expires with the window it started.
  async takeSendSlot(topic: string, key: string, limit: number, windowEnd = dayjs().add(1, "day")) {
    return (await this.#cache.incr(topic, hashToken(key), 1, { expireAt: windowEnd })) <= limit;
  }
  //? Misses count per account and caller address, so a stranger who knows the accountId locks out only their own
  //? address; the account-wide count only bounds guesses spread over many addresses, and no ordinary sign-in resets it.
  //? Security: a try is counted before its password is compared, or guesses sent together would all pass a count none
  //? of them is in yet; `clearSigninFailures` takes a right one back out.
  async takeSigninTry(accountId: string, ip: string | null): Promise<SigninTry> {
    const callerTries = await this.#countSignin("signinFails", SignChallenge.#signinCallerKeyOf(accountId, ip), 1);
    if (callerTries > SignChallenge.maxSigninFails)
      return { accountId, ip, callerTries, accountTries: 0, lock: "caller" };
    const accountTries = await this.#countSignin("accountSigninFails", SignChallenge.#signinKeyOf(accountId), 1);
    if (accountTries <= SignChallenge.maxAccountSigninFails)
      return { accountId, ip, callerTries, accountTries, lock: null };
    return { accountId, ip, callerTries, accountTries, lock: "account" };
  }
  failSignin({ accountId, ip, callerTries, accountTries }: SigninTry) {
    const isAccountLocked = accountTries === SignChallenge.maxAccountSigninFails;
    if (isAccountLocked || callerTries === SignChallenge.maxSigninFails)
      emitSecuritySignal({
        kind: "signinLocked",
        subject: this.#subject,
        accountId,
        ip,
        scope: isAccountLocked ? "account" : "caller",
      });
  }
  async clearSigninFailures({ accountId, ip }: SigninTry) {
    await this.#cache.delete("signinFails", SignChallenge.#signinCallerKeyOf(accountId, ip));
    await this.#countSignin("accountSigninFails", SignChallenge.#signinKeyOf(accountId), -1);
  }
  //? Called only once a mailed reset secret was used: an attacker without the mailbox cannot clear their own lock.
  async clearAccountSigninFailures(accountId: string) {
    await this.#cache.delete("accountSigninFails", SignChallenge.#signinKeyOf(accountId));
  }
  async #countSignin(topic: "signinFails" | "accountSigninFails", key: string, by: number) {
    return await this.#cache.incr(topic, key, by, { expireAt: dayjs().add(15, "minute") });
  }
  static #signinCallerKeyOf(accountId: string, ip: string | null) {
    return hashToken(JSON.stringify([spellAccountId(accountId), ip ? addressBlockOf(ip) : ""]));
  }
  static #signinKeyOf(accountId: string) {
    return hashToken(spellAccountId(accountId));
  }
  static #dummyHash: Promise<string> | undefined;
  //? An account with no password, or none at all, still pays for one bcrypt verify, so the answer time does not
  //? tell which account ids exist.
  static async isStoredPasswordMatch(password: string, stored: string | null | undefined) {
    if (stored) return await isPasswordMatch(password, stored);
    SignChallenge.#dummyHash ??= hashPassword(createOpaqueToken());
    await isPasswordMatch(password, await SignChallenge.#dummyHash);
    return false;
  }
  //? bcrypt reads at most 72 bytes, so anything past them would be silently ignored.
  static readonly #passwordMaxBytes = 72;
  static readonly #passwordMinLength = 7;
  static assertPassword(password: string) {
    const bytes = new TextEncoder().encode(password).length;
    if (password.length < SignChallenge.#passwordMinLength || bytes > SignChallenge.#passwordMaxBytes)
      throw new Err("user.error.invalidPasswordLength", { min: SignChallenge.#passwordMinLength });
  }
  async logResetTime(userId: string, at = dayjs()) {
    await this.#cache.set("lastResetAt", userId, at.toDate().getTime(), { expireAt: at.add(3, "minute") });
  }
  async clearResetTime(userId: string) {
    await this.#cache.delete("lastResetAt", userId);
  }
  async isResetable(userId: string) {
    const lastResetTime = await this.#cache.get<number>("lastResetAt", userId);
    const lastResetAt = lastResetTime ? dayjs(lastResetTime) : undefined;
    return !lastResetAt || lastResetAt.isBefore(dayjs().subtract(3, "minute"));
  }
  // A reset only offers a second password; the stored one changes when the mailbox owner signs in with it, so
  // asking for a reset cannot lock the account out.
  async setResetPassword(userId: string, password: string, expireAt = dayjs().add(30, "minute")) {
    await this.#cache.set("resetPassword", userId, await hashPassword(password), { expireAt });
  }
  //? A mail server that went silent may still deliver this one, so it opens the account without voiding an earlier mail's.
  async setUnconfirmedResetPassword(userId: string, password: string, expireAt = dayjs().add(30, "minute")) {
    await this.#cache.set("unconfirmedResetPassword", userId, await hashPassword(password), { expireAt });
  }
  async consumeResetPassword(userId: string, password: string) {
    for (const topic of ["resetPassword", "unconfirmedResetPassword"] as const) {
      const hashedPassword = await this.#cache.get<string>(topic, userId);
      if (!hashedPassword || !(await isPasswordMatch(password, hashedPassword))) continue;
      if ((await this.#cache.getDel<string>(topic, userId)) !== hashedPassword) return false;
      await this.#cache.delete(topic === "resetPassword" ? "unconfirmedResetPassword" : "resetPassword", userId);
      return true;
    }
    return false;
  }
  //? The first names the key a departure is written under; one written under the second, or under no key, is still found.
  static readonly #leaveKeyNames = ["akan-shared-leave-v1", "signChallenge/leftAt"];
  static #leaveHashKeys: Buffer[] = [];
  static #leaveDays = 365;
  static configureLeaveRecord({ hashKey, days }: LeaveRecordPolicy) {
    SignChallenge.#leaveHashKeys = hashKey
      ? SignChallenge.#leaveKeyNames.map((name) => Buffer.from(hkdfSync("sha256", hashKey, "", name, 32)))
      : [];
    SignChallenge.#leaveDays = days;
  }
  //? A bare hash of a phone number is reversed by trying them all, so the one written, the first, is keyed. The others
  //? are read alone, and each in both spellings: before an address was folded it was recorded as it was typed.
  static #leaveHashesOf(key: string) {
    const spellings = [foldAccountId(key), key];
    const keyed = SignChallenge.#leaveHashKeys.flatMap((secret) =>
      spellings.map((spelling) => createHmac("sha256", secret).update(spelling).digest("hex")),
    );
    return [...new Set([...keyed, ...spellings.map((spelling) => hashToken(spelling))])];
  }
  // Written once a removal lands, so a removal a hook refuses records nothing; a re-signup cannot read the removed row.
  async recordLeave(keys: string[], at = dayjs()) {
    if (!SignChallenge.#leaveDays) return;
    const expireAt = at.add(SignChallenge.#leaveDays, "day");
    await Promise.all(
      keys.map((key) => {
        const [hash = ""] = SignChallenge.#leaveHashesOf(key);
        return this.#cache.set("leftAt", hash, at.valueOf(), { expireAt });
      }),
    );
  }
  //? For an app that promises some of its accounts a shorter memory than `leaveRecordDays`; 0 days forgets them at once.
  async trimLeaveRecord(keys: string[], keepDays: number) {
    await Promise.all(
      keys
        .flatMap((key) => SignChallenge.#leaveHashesOf(key))
        .map(async (hash) => {
          const leftAt = Number((await this.#cache.get<number>("leftAt", hash)) ?? 0);
          if (!leftAt) return;
          const expireAt = dayjs(leftAt).add(keepDays, "day");
          if (expireAt.isAfter(dayjs())) await this.#cache.set("leftAt", hash, leftAt, { expireAt });
          else await this.#cache.delete("leftAt", hash);
        }),
    );
  }
  async assertResignable(key: string, resignupDays: number) {
    if (!resignupDays) return;
    const found = await Promise.all(
      SignChallenge.#leaveHashesOf(key).map(async (hash) => await this.#cache.get<number>("leftAt", hash)),
    );
    const leftAt = Math.max(...found.map((at) => Number(at ?? 0)));
    if (leftAt && dayjs(leftAt).add(resignupDays, "day").isAfter(dayjs()))
      throw new Err("user.error.resignupNotAvailable", { days: resignupDays });
  }
}
