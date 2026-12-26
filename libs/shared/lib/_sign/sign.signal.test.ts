import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as userSpec from "@libs/shared/lib/user/user.signal.spec";
import { setMemberPolicy, SignCode, type SignupCandidate } from "@libs/shared/srvkit";
import { OAuthPkce } from "akanjs/server";
import { getLiveService, getOrSetupSignalTestFetch, sample, until } from "akanjs/test";

import type * as cnst from "../cnst";
import type { UserService } from "../user/user.service";
import type { fetch as sharedFetch } from "../useServer";
import type { SignService } from "./sign.service";

describe("Sign Signal", () => {
  let fetch: typeof sharedFetch;
  beforeAll(async () => {
    fetch = await getOrSetupSignalTestFetch<typeof sharedFetch>();
  });

  it("opens a sign-up holding the account id and mails its code in one call", async () => {
    const accountId = userSpec.testEmail();
    const { userId, signupToken } = await fetch.generatePrepareUserWithAccountId(accountId, true);
    await expect(fetch.verifyEmailInPrepareUser(userId, "000000", signupToken)).rejects.toThrow();
    await fetch.verifyEmailInPrepareUser(userId, userSpec.testEmailCode, signupToken);
    await fetch.setPasswordInPrepareUser(userId, accountId, sample.string({ length: 12 }), signupToken);
    expect((await fetch.activateUser(userId, signupToken)).jwt).toBeTruthy();
  });

  it("goes on by the address and the number the draft holds, when the page lost them in a reload", async () => {
    const accountId = userSpec.testEmail();
    const password = sample.string({ length: 12 });
    const { userId, signupToken } = await fetch.generatePrepareUserWithAccountId(accountId, true);
    await fetch.verifyEmailInPrepareUser(userId, userSpec.testEmailCode, signupToken);
    await expect(fetch.setPasswordInPrepareUser(userId, `other-${accountId}`, password, signupToken)).rejects.toThrow(
      /invalidAccountId/,
    );
    await expect(fetch.setPasswordInPrepareUser(userId, null, password, "forged")).rejects.toThrow();
    expect(await fetch.setPasswordInPrepareUser(userId, null, password, signupToken)).toBe(true);
    await fetch.activateUser(userId, signupToken);
    expect((await fetch.signinWithPassword(accountId, password)).jwt).toBeTruthy();

    const [, , , , , phone = ""] = userSpec.testPhones;
    const ticket = await fetch.startPhoneSign(phone, "dummy", null);
    if (!ticket) throw new Error("a new number opened no draft");
    await expect(fetch.verifyPhoneInPrepareUser(ticket.userId, null, "000000", ticket.signupToken)).rejects.toThrow(
      /invalidPhoneCode/,
    );
    const { signupToken: phoneToken } = ticket;
    expect(await fetch.verifyPhoneInPrepareUser(ticket.userId, null, userSpec.testPhoneCode, phoneToken)).toBe(true);
    expect((await getLiveService<UserService>("user").getUser(ticket.userId)).verifies).toContain("phone");

    const empty = await fetch.generatePrepareUser(null);
    await expect(fetch.setPasswordInPrepareUser(empty.userId, null, password, empty.signupToken)).rejects.toThrow(
      /noAccountId/,
    );
    await expect(
      fetch.verifyPhoneInPrepareUser(empty.userId, null, userSpec.testPhoneCode, empty.signupToken),
    ).rejects.toThrow(/invalidPhoneNumber/);
  });

  it("opens no sign-up for an id that is not an email address, or that is shaped like an SSO id", async () => {
    for (const accountId of ["plain-name", `github:${Date.now()}`])
      await expect(fetch.generatePrepareUserWithAccountId(accountId, false)).rejects.toThrow(/signupAccountIdNotEmail/);
  });

  it("lets in whom the app's sign-up policy admits, asked again as the draft becomes an account", async () => {
    const [stranger, member] = [userSpec.testEmail(), userSpec.testEmail()];
    const isOurs = ({ accountId, phone }: SignupCandidate) => !phone && accountId === member;
    const early = await fetch.generatePrepareUserWithAccountId(stranger, true);
    await fetch.verifyEmailInPrepareUser(early.userId, userSpec.testEmailCode, early.signupToken);
    setMemberPolicy({ canSignup: isOurs });
    try {
      await expect(fetch.activateUser(early.userId, early.signupToken)).rejects.toThrow(/signupNotAllowed/);
      await expect(fetch.generatePrepareUserWithAccountId(stranger, true)).rejects.toThrow(/signupNotAllowed/);
      const draft = await fetch.generatePrepareUser(null);
      await expect(fetch.setAccountIdInPrepareUser(draft.userId, stranger, draft.signupToken)).rejects.toThrow(
        /signupNotAllowed/,
      );
      const [, , , , , phone = ""] = userSpec.testPhones;
      await expect(fetch.startPhoneSign(phone, "dummy", null)).rejects.toThrow(/signupNotAllowed/);

      const { userId, signupToken } = await fetch.generatePrepareUserWithAccountId(member, true);
      await fetch.verifyEmailInPrepareUser(userId, userSpec.testEmailCode, signupToken);
      expect((await fetch.activateUser(userId, signupToken)).jwt).toBeTruthy();
    } finally {
      setMemberPolicy({});
    }
    expect((await fetch.activateUser(early.userId, early.signupToken)).jwt).toBeTruthy();
  });

  it("opens no sign-up for an account id already in use", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const accountId = await agent.fetch.myAccountId();
    if (!accountId) throw new Error("the agent has no account id");
    await expect(fetch.generatePrepareUserWithAccountId(accountId, false)).rejects.toThrow();
  });

  it("answers a password reset the same whether or not the address has an account, up to its limits", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const known = (await agent.fetch.myAccountId()) ?? "";
    const answerOf = async (call: Promise<unknown>) =>
      await call.then(String, (error: unknown) => (error instanceof Error ? error.message : String(error)));
    const resetOf = async (accountId: string) => {
      const answers = [await answerOf(fetch.resetPasswordWithSignToken(accountId, "a-new-password", "none"))];
      for (let sendNum = 0; sendNum < 6; sendNum++)
        answers.push(await answerOf(fetch.requestEmailCodeForResetPassword(accountId)));
      for (let missNum = 0; missNum < 4; missNum++)
        answers.push(await answerOf(fetch.verifyEmailCodeForResetPassword(accountId, "000000")));
      return answers;
    };
    SignCode.setLimits({ dailyMisses: 3 });
    try {
      const answers = await resetOf(known);
      expect(answers[0]).toMatch(/invalidSignToken/);
      expect(answers.slice(1, 6)).toEqual(Array.from({ length: 5 }, () => "true"));
      expect(answers[6]).toMatch(/tooManyEmailCodes/);
      for (const answer of answers.slice(7, 10)) expect(answer).toMatch(/invalidEmailCode/);
      expect(answers[10]).toMatch(/tooManyCodeFailures/);
      expect(await resetOf(userSpec.testEmail())).toEqual(answers);
    } finally {
      SignCode.setLimits({ dailyMisses: SignCode.maxDailyCodeMisses });
    }
  });

  it("opens a draft for a new number, then texts a known one a sign-in code that the right code alone spends", async () => {
    const [, , phone = ""] = userSpec.testPhones;
    const phoneCode = userSpec.testPhoneCode;
    const wrongCode = String((Number(phoneCode) + 1) % 1_000_000).padStart(6, "0");
    const ticket = await fetch.startPhoneSign(phone, "dummy", null);
    if (!ticket) throw new Error("a new number opened no draft");
    await expect(fetch.activateUser(ticket.userId, ticket.signupToken)).rejects.toThrow(/signupNotVerified/);
    await fetch.verifyPhoneInPrepareUser(ticket.userId, phone, phoneCode, ticket.signupToken);
    await fetch.setAccountIdInPrepareUser(ticket.userId, userSpec.testEmail(), ticket.signupToken);
    await fetch.requestEmailCodeInPrepareUser(ticket.userId, ticket.signupToken);
    await fetch.verifyEmailInPrepareUser(ticket.userId, userSpec.testEmailCode, ticket.signupToken);
    await fetch.activateUserWithAgreePolicies(ticket.userId, ["privacy", "termsofservice"], ticket.signupToken);

    expect(await fetch.startPhoneSign(phone, "dummy", null)).toBeNull();
    await expect(fetch.signinWithPhoneCode(phone, wrongCode)).rejects.toThrow(/invalidPhoneCode/);
    expect((await fetch.signinWithPhoneCode(phone, phoneCode)).jwt).toBeTruthy();
  });

  it("takes a number for the same account however it is typed, also one stored as typed before", async () => {
    const [, , , phone = ""] = userSpec.testPhones;
    const digits = phone.replaceAll("-", "");
    const spellings = [digits, phone.replaceAll("-", " "), `+82 ${digits.slice(1)}`, `0-${digits.slice(1)}`];
    const ticket = await fetch.startPhoneSign(digits, "dummy", null);
    if (!ticket) throw new Error("a new number opened no draft");
    await fetch.verifyPhoneInPrepareUser(ticket.userId, phone, userSpec.testPhoneCode, ticket.signupToken);
    await fetch.setAccountIdInPrepareUser(ticket.userId, userSpec.testEmail(), ticket.signupToken);
    await fetch.requestEmailCodeInPrepareUser(ticket.userId, ticket.signupToken);
    await fetch.verifyEmailInPrepareUser(ticket.userId, userSpec.testEmailCode, ticket.signupToken);
    await fetch.activateUserWithAgreePolicies(ticket.userId, ["privacy"], ticket.signupToken);

    for (const typed of spellings) expect(await fetch.userExistsHasPhone(typed)).toBe(true);
    expect(await fetch.startPhoneSign(phone, "dummy", null)).toBeNull();
    expect((await fetch.signinWithPhoneCode(`+82 ${digits.slice(1)}`, userSpec.testPhoneCode)).jwt).toBeTruthy();

    const { userModel } = getLiveService<UserService>("user");
    await userModel.User.updateOne({ id: ticket.userId }, { phone: digits });
    expect(await fetch.startPhoneSign(phone, "dummy", null)).toBeNull();
    expect((await fetch.signinWithPhoneCode(phone, userSpec.testPhoneCode)).jwt).toBeTruthy();
  });

  it("texts one phone ten codes a day, not ten for each way to type its number", async () => {
    const [, , , , phone = ""] = userSpec.testPhones;
    const digits = phone.replaceAll("-", "");
    const typedAt = (idx: number) => `${digits.slice(0, idx)}-${digits.slice(idx)}`;
    for (const idx of Array.from({ length: 10 }, (_, idx) => idx + 1))
      await (fetch.clone() as typeof sharedFetch).startPhoneSign(typedAt(idx), "dummy", null);
    await expect(fetch.startPhoneSign(phone, "dummy", null)).rejects.toThrow(/tooManyPhoneCodes/);
  });

  it("opens no draft for a text that is no phone number", async () => {
    for (const phone of ["", "ann@example.com", "010-12", `010-1234-${"5".repeat(20)}`])
      await expect(fetch.startPhoneSign(phone, "dummy", null)).rejects.toThrow(/invalidPhoneNumber/);
  });

  it("signs no one in on a number that is on no account", async () => {
    await expect(fetch.signinWithPhoneCode("010-9999-0003", "000000")).rejects.toThrow();
  });
});

describe("One Mailbox, One Account", () => {
  let fetch: typeof sharedFetch;
  let userModel: UserService["userModel"];
  let signService: SignService;
  const password = "right-pw-1234";
  const capitalOf = (accountId: string) => `${accountId.charAt(0).toUpperCase()}${accountId.slice(1)}`;
  const mailbox = () => `kang${userSpec.testEmail()}`;
  const spellingsOf = (accountId: string) => [
    accountId,
    capitalOf(accountId),
    accountId.toUpperCase(),
    ` ${accountId} `,
  ];
  const as = () => fetch.clone() as typeof sharedFetch;
  const signup = async (accountId: string, pw = password) => {
    const person = as();
    const { userId, signupToken } = await person.generatePrepareUserWithAccountId(accountId, true);
    await person.verifyEmailInPrepareUser(userId, userSpec.testEmailCode, signupToken);
    await person.setPasswordInPrepareUser(userId, accountId, pw, signupToken);
    await person.activateUser(userId, signupToken);
    return userId;
  };
  const storeAs = async (userId: string, accountId: string) =>
    await userModel.User.updateOne({ id: userId }, { accountId });
  const signedInAs = async (accountId: string, pw = password) => {
    const person = as();
    const { jwt } = await person.signinWithPassword(accountId, pw);
    return (await (person.clone({ jwt }) as typeof sharedFetch).getSelf())?.id;
  };
  const ssoSignin = async (ssoType: cnst.SsoType["value"], accountId: string) => {
    const codeVerifier = `${crypto.randomUUID()}${crypto.randomUUID()}`;
    const state = await signService.startNativeSso(ssoType, {
      callbackScheme: signService.nativeSsoPolicy.callbackSchemes[0] ?? "shared",
      codeChallenge: OAuthPkce.challengeOf(codeVerifier),
      nonce: "one-mailbox-test",
      origin: "https://signup.test",
      lang: "en",
      returnPage: false,
    });
    const start = await signService.takeNativeSso(state);
    if (!start) throw new Error("the native sign-in start was not stored");
    const result = await signService.handOffNativeSso(start, async () => ({ accountId, nickname: "" }));
    if (!("code" in result)) throw new Error(result.error);
    return await as().exchangeSsoCode(result.code, codeVerifier);
  };
  beforeAll(async () => {
    fetch = await getOrSetupSignalTestFetch<typeof sharedFetch>();
    ({ userModel } = getLiveService<UserService>("user"));
    signService = getLiveService<SignService>("sign");
  });

  it("stores a new id in one spelling, takes the steps after it as typed, and opens no second account", async () => {
    const accountId = mailbox();
    const userId = await signup(capitalOf(accountId));
    expect(await userModel.getAccountId(userId)).toBe(accountId);
    for (const typed of spellingsOf(accountId)) {
      expect([typed, await signedInAs(typed)]).toEqual([typed, userId]);
      expect(await as().userExistsHasAccountId(typed)).toBe(true);
      await expect(as().generatePrepareUserWithAccountId(typed, false)).rejects.toThrow(/accountIdAlreadyExists/);
    }
  });

  it("finds an account stored as typed before by any spelling, and lets nobody else take its mailbox", async () => {
    for (const respell of [
      capitalOf,
      (id: string) => id.replace("signup", "Signup"),
      (id: string) => id.toUpperCase(),
    ]) {
      const accountId = mailbox();
      const userId = await signup(accountId);
      const stored = respell(accountId);
      await storeAs(userId, stored);
      for (const typed of [stored, ...spellingsOf(accountId)]) {
        expect([stored, typed, await signedInAs(typed)]).toEqual([stored, typed, userId]);
        expect(await as().userExistsHasAccountId(typed)).toBe(true);
        await expect(as().generatePrepareUserWithAccountId(typed, false)).rejects.toThrow(/accountIdAlreadyExists/);
      }
      expect(await userModel.getAccountId(userId)).toBe(stored);
    }
  });

  it("resets the password of an account stored as typed before, mailing the address the account holds", async () => {
    const accountId = mailbox();
    const userId = await signup(accountId);
    const stored = capitalOf(accountId);
    await storeAs(userId, stored);
    const mail = spyOn(signService.emailApi, "sendPasswordResetMail").mockResolvedValue(true);
    try {
      await as().resetPassword(accountId);
      const [sentTo, temporary = ""] = await until(() => mail.mock.calls[0]);
      expect(sentTo).toBe(stored);
      expect(await until(async () => await signedInAs(accountId, temporary).catch(() => null))).toBe(userId);
    } finally {
      mail.mockRestore();
    }
    const person = as();
    await person.requestEmailCodeForResetPassword(accountId);
    const signToken = await person.verifyEmailCodeForResetPassword(accountId.toUpperCase(), userSpec.testEmailCode);
    await person.resetPasswordWithSignToken(capitalOf(accountId), "chosen-pw-1234", signToken);
    expect(await signedInAs(accountId, "chosen-pw-1234")).toBe(userId);
  });

  it("signs a provider's lower-case address in to the account that provider opened under a capital", async () => {
    const accountId = mailbox();
    const userId = await signup(accountId);
    await userModel.User.updateOne({ id: userId }, { accountId: capitalOf(accountId), verifies: ["google"] });
    for (const answered of [accountId, capitalOf(accountId)])
      expect((await ssoSignin("google", answered)).jwt).toBeTruthy();

    const other = mailbox();
    await storeAs(await signup(other), capitalOf(other));
    await expect(ssoSignin("google", other)).rejects.toThrow(/noVerifiesInUser/);
    const newcomer = await ssoSignin("kakao", capitalOf(mailbox()));
    const opened = await userModel.getAccountId(newcomer.prepareUserId ?? "");
    expect(opened).toBe(opened.toLowerCase());
  });

  it("takes an address with a letter outside a to z for a mailbox of its own", async () => {
    for (const [ascii, other] of [
      ["i", "ı"],
      ["s", "ſ"],
      ["k", "\u212A"],
    ]) {
      const rest = userSpec.testEmail();
      const userId = await signup(`${ascii}${rest}`);
      await userModel.User.updateOne(
        { id: userId },
        { accountId: `${ascii?.toUpperCase()}${rest}`, verifies: ["google", "password"] },
      );
      expect(await userModel.accountIdHolders.exists(`${other}${rest}`)).toBe(false);
      expect((await ssoSignin("google", `${other}${rest}`)).prepareUserId).toBeTruthy();
      await expect(signedInAs(`${other}${rest}`)).rejects.toThrow(/invalidCredentials/);
      expect(await signedInAs(`${ascii}${rest}`)).toBe(userId);
    }
  });

  it("keeps signing each of a mailbox's two accounts in by the spelling it was made with", async () => {
    const accountId = mailbox();
    const [typedPw, googlePw] = ["typed-pw-1234", "google-pw-1234"];
    const typedUserId = await signup(accountId, typedPw);
    await storeAs(typedUserId, `moved-${accountId}`);
    const googleUserId = await signup(accountId, googlePw);
    await userModel.User.updateOne({ id: googleUserId }, { verifies: ["google", "password"] });
    await storeAs(typedUserId, capitalOf(accountId));

    expect(await signedInAs(capitalOf(accountId), typedPw)).toBe(typedUserId);
    expect(await signedInAs(accountId, googlePw)).toBe(googleUserId);
    expect(await signedInAs(accountId.toUpperCase(), googlePw)).toBe(googleUserId);
    expect((await ssoSignin("google", accountId)).jwt).toBeTruthy();
    await expect(signedInAs(accountId, typedPw)).rejects.toThrow(/invalidCredentials/);

    await userModel.User.removeById(googleUserId);
    expect(await signedInAs(accountId, typedPw)).toBe(typedUserId);
  });

  it("counts the misses on one mailbox together, however each was typed", async () => {
    const accountId = mailbox();
    await signup(accountId);
    const stranger = as();
    const typed = Array.from({ length: 10 }, (_, idx) => spellingsOf(accountId)[idx % 4] ?? accountId);
    for (const spelling of typed)
      await expect(stranger.signinWithPassword(spelling, "wrong-password")).rejects.toThrow(/invalidCredentials/);
    await expect(stranger.signinWithPassword(accountId, password)).rejects.toThrow(/tooManySigninAttempts/);
  });
});
