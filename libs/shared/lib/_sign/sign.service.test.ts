import { describe, expect, spyOn, test } from "bun:test";
import { MemberPolicy, type NativeSsoResult, setMemberPolicy, type SignupCandidate } from "@libs/shared/srvkit";
import { createOpaqueToken } from "@libs/util/srvkit";
import * as base from "akanjs/base";
import { Err } from "akanjs/common";
import { OAuthPkce } from "akanjs/server";
import { until } from "akanjs/test";

import type * as cnst from "../cnst";
import type * as db from "../db";
import { UserModel } from "../user/user.document";
import { UserService } from "../user/user.service";
import { SignService } from "./sign.service";

process.env.AKAN_PUBLIC_APP_NAME ??= "shared";
process.env.AKAN_PUBLIC_REPO_NAME ??= "akanjs";
process.env.AKAN_PUBLIC_SERVE_DOMAIN ??= "localhost";

const user = {
  id: "u1",
  nickname: "cli",
  roles: ["user"],
  images: [],
  profileStatus: "prepare",
  status: "active",
} as unknown as db.User;

const signServiceOf = (userModel: UserModel, userService = new UserService()) => {
  Object.defineProperty(userService, "userModel", { value: userModel });
  Object.defineProperty(userModel, "accountIdHolders", {
    value: { storedIdOf: async (accountId: string) => accountId },
  });
  const service = new SignService();
  Object.defineProperty(service, "userService", { value: userService });
  return service;
};

describe("SignService native SSO handoff", () => {
  const prepareUserId = "65f0c0ffee0123456789abcd";
  const memoryMap = () => {
    const map = new Map<string, cnst.SsoHandoff>();
    return {
      set: async (key: string, value: cnst.SsoHandoff) => {
        map.set(key, value);
      },
      getDel: async (key: string) => {
        const value = map.get(key);
        map.delete(key);
        return value;
      },
    };
  };
  const nativeServiceOn = ({
    knownAccountId,
    resignupDays = 0,
  }: {
    knownAccountId?: string;
    resignupDays?: number;
  } = {}) => {
    const prepared: { accountId?: string; nickname?: string } = {};
    const checkedResignupDays: number[] = [];
    const prepareUser = {
      id: prepareUserId,
      nickname: "",
      rename(nickname: string) {
        prepared.nickname = nickname;
        return this;
      },
      save: async () => prepareUser,
    };
    const userModel = new UserModel();
    Object.defineProperty(userModel, "findIdByAccountId", {
      value: async (accountId: string) => (accountId === knownAccountId ? user.id : null),
    });
    Object.defineProperty(userModel, "pickByAccountId", {
      value: async () => ({ id: user.id, verifies: ["google", "apple"] }),
    });
    Object.defineProperty(userModel, "getUser", { value: async () => user });
    Object.defineProperty(userModel, "createPrepareUser", { value: async () => prepareUser });
    Object.defineProperty(userModel, "getPrepareUser", { value: async () => prepareUser });
    Object.defineProperty(userModel, "setSsoInPrepareUser", {
      value: async (_userId: string, accountId: string, _ssoType: string, days = 0) => {
        prepared.accountId = accountId;
        checkedResignupDays.push(days);
      },
    });
    Object.defineProperty(userModel, "makeUniqueNickname", { value: async (nickname: string) => nickname });
    const appleTokens = new Map<string, string>();
    Object.defineProperty(userModel, "setAppleRefreshToken", {
      value: async (userId: string, token: string) => {
        appleTokens.set(userId, token);
      },
    });
    const userService = new UserService();
    Object.defineProperty(userService, "issueSignupToken", { value: async () => "signup-token" });
    Object.defineProperty(userService, "summaryService", { value: { incValue: async () => true } });
    Object.defineProperty(userService, "_issueUserToken", {
      value: async () => ({ jwt: "jwt", refreshToken: "refresh" }),
    });
    const service = signServiceOf(userModel, userService);
    Object.defineProperty(service, "signupPolicy", { value: { activateVerifies: [] } });
    Object.defineProperty(service, "nativeSsoPolicy", {
      value: { callbackSchemes: ["koyo"], primaryHostFor: ["google"] },
    });
    Object.defineProperty(service, "host", { value: "koyo.example" });
    Object.defineProperty(service, "ssoStarts", { value: memoryMap() });
    Object.defineProperty(service, "ssoCodes", { value: memoryMap() });
    Object.defineProperty(service, "settingService", { value: { getActiveSetting: async () => ({ resignupDays }) } });
    return { service, prepared, checkedResignupDays, appleTokens };
  };
  const startOf = (verifier: string) => ({
    callbackScheme: "koyo",
    codeChallenge: OAuthPkce.challengeOf(verifier),
    nonce: "app-nonce",
    origin: "https://office.akanjs.com",
    lang: "ko",
    returnPage: true,
  });
  const handOff = async (
    service: SignService,
    verifier: string,
    accountId = "ann@example.com",
    appleRefreshToken?: string,
  ) => {
    const state = await service.startNativeSso(appleRefreshToken ? "apple" : "google", startOf(verifier));
    const start = await service.takeNativeSso(state);
    if (!start) throw new Error("the start was not stored");
    return await service.handOffNativeSso(start, async () => ({ accountId, nickname: "Ann", appleRefreshToken }));
  };
  const codeOf = (result: NativeSsoResult) => ("code" in result ? result.code : "");

  test("members a policy keeps off a provider neither sign up nor in with it, and an operator still does", async () => {
    const { service, prepared } = nativeServiceOn({ knownAccountId: "ann@example.com" });
    const web = async (accountId: string, ssoFor: "user" | "admin") =>
      await service.handleSsoCallback({ accountId, nickname: "New" }, "google", {
        ssoFor,
        signinRedirect: "/",
        signupRedirect: "/",
        adminRedirect: "/admin",
      });
    setMemberPolicy({ canSso: (ssoType) => ssoType === "apple" });
    try {
      for (const accountId of ["new@example.com", "ann@example.com"])
        await expect(web(accountId, "user")).rejects.toThrow("user.error.memberSsoNotAllowed");
      await expect(service.startNativeSso("google", startOf(createOpaqueToken()))).rejects.toThrow(
        "user.error.memberSsoNotAllowed",
      );
      expect(prepared).toEqual({});
      expect(await service.startNativeSso("apple", startOf(createOpaqueToken()))).toBeTruthy();
      Object.defineProperty(service, "adminService", { value: { ssoSigninAdmin: async () => ({ jwt: "jwt" }) } });
      expect((await web("root@example.com", "admin")).redirect).toBe("/admin");
    } finally {
      setMemberPolicy({});
    }
  });

  test("a sign-up policy hears of a provider's new account, and not of one that signs in", async () => {
    const { service, prepared } = nativeServiceOn({ knownAccountId: "ann@example.com" });
    const asked: SignupCandidate[] = [];
    setMemberPolicy({ canSignup: (candidate) => asked.push(candidate) > 1 });
    try {
      const known = createOpaqueToken();
      const signin = await service.exchangeNativeSsoCode(codeOf(await handOff(service, known)), known);
      expect(signin.jwt).toBeTruthy();
      expect(asked).toEqual([]);
      const refused = createOpaqueToken();
      const code = codeOf(await handOff(service, refused, "new@example.com"));
      await expect(service.exchangeNativeSsoCode(code, refused)).rejects.toThrow("user.error.signupNotAllowed");
      expect(asked).toEqual([{ accountId: "new@example.com", phone: null, ssoType: "google" }]);
      expect(prepared).toEqual({});
    } finally {
      setMemberPolicy({});
    }
  });

  test("a callback scheme outside the allowed list is refused", async () => {
    const { service } = nativeServiceOn();
    const start = { ...startOf(createOpaqueToken()), callbackScheme: "otherapp" };
    await expect(service.startNativeSso("google", start)).rejects.toThrow();
  });

  test("only a provider moved to the first host sends a native sign-in back there", () => {
    const { service } = nativeServiceOn();
    expect(service.nativeSsoOrigin("google")).toBe("https://koyo.example");
    expect(service.nativeSsoOrigin("apple")).toBeNull();
  });

  test("the start is consumed by the first callback that names its state", async () => {
    const { service } = nativeServiceOn();
    const state = await service.startNativeSso("google", startOf(createOpaqueToken()));
    expect(await service.takeNativeSso(state)).not.toBeNull();
    expect(await service.takeNativeSso(state)).toBeNull();
  });

  test("the provider's answer becomes a one-time code, never a token", async () => {
    const { service } = nativeServiceOn({ knownAccountId: "ann@example.com" });
    const result = await handOff(service, createOpaqueToken());
    expect(Object.keys(result)).toEqual(["code"]);
    expect(codeOf(result)).not.toBe("");
  });

  test("the start keeps what the browser's last page needs", async () => {
    const { service } = nativeServiceOn();
    const start = await service.takeNativeSso(await service.startNativeSso("google", startOf(createOpaqueToken())));
    expect(start?.lang).toBe("ko");
    expect(start?.returnPage).toBe(true);
  });

  test("a known account exchanges the code and its verifier for a session, once", async () => {
    const { service } = nativeServiceOn({ knownAccountId: "ann@example.com" });
    const verifier = createOpaqueToken();
    const code = codeOf(await handOff(service, verifier));
    const signin = await service.exchangeNativeSsoCode(code, verifier);
    expect(signin.jwt).toBe("jwt");
    expect(signin.refreshToken).toBe("refresh");
    expect(signin.prepareUserId).toBeFalsy();
    await expect(service.exchangeNativeSsoCode(code, verifier)).rejects.toThrow();
  });

  test("a wrong verifier spends the code, so the right one cannot follow", async () => {
    const { service } = nativeServiceOn({ knownAccountId: "ann@example.com" });
    const verifier = createOpaqueToken();
    const code = codeOf(await handOff(service, verifier));
    await expect(service.exchangeNativeSsoCode(code, createOpaqueToken())).rejects.toThrow();
    await expect(service.exchangeNativeSsoCode(code, verifier)).rejects.toThrow();
  });

  test("a new account comes back as a prepare user named after the provider profile", async () => {
    const { service, prepared } = nativeServiceOn();
    const verifier = createOpaqueToken();
    const signin = await service.exchangeNativeSsoCode(codeOf(await handOff(service, verifier)), verifier);
    expect(signin.prepareUserId).toBe(prepareUserId);
    expect(signin.signupToken).toBeTruthy();
    expect(signin.jwt).toBeFalsy();
    expect(prepared).toEqual({ accountId: "ann@example.com", nickname: "Ann" });
  });

  test("a new account waits out the re-signup days, like an email or phone sign-up", async () => {
    const { service, checkedResignupDays } = nativeServiceOn({ resignupDays: 7 });
    const verifier = createOpaqueToken();
    await service.exchangeNativeSsoCode(codeOf(await handOff(service, verifier)), verifier);
    expect(checkedResignupDays).toEqual([7]);
  });

  test("a list of the providers members may use is asked before the policy, and an empty one admits none", async () => {
    const { service } = nativeServiceOn();
    const start = async (ssoType: "google" | "apple") =>
      await service.startNativeSso(ssoType, startOf(createOpaqueToken()));
    setMemberPolicy({ canSso: () => true });
    try {
      MemberPolicy.limitSso(["apple"]);
      expect(await start("apple")).toBeTruthy();
      await expect(start("google")).rejects.toThrow("user.error.memberSsoNotAllowed");
      MemberPolicy.limitSso([]);
      await expect(start("apple")).rejects.toThrow("user.error.memberSsoNotAllowed");
    } finally {
      MemberPolicy.limitSso(null);
      setMemberPolicy({});
    }
    expect(await start("google")).toBeTruthy();
  });

  test("a web sign-up hands its token over under the `__Host-` name outside local", async () => {
    const { service } = nativeServiceOn();
    const ssoCookie = { ssoFor: "user", signinRedirect: "/", signupRedirect: "/signup" } as const;
    const env = base.getEnv();
    const getEnv = spyOn(base, "getEnv").mockReturnValue({ ...env, operationMode: "cloud" });
    try {
      const cloud = await service.handleSsoCallback(
        { accountId: "new@example.com", nickname: "New" },
        "google",
        ssoCookie,
      );
      getEnv.mockReturnValue({ ...env, operationMode: "local" });
      const local = await service.handleSsoCallback(
        { accountId: "new@example.com", nickname: "New" },
        "google",
        ssoCookie,
      );
      expect(cloud.cookie).toEqual({ "__Host-signupToken": "signup-token" });
      expect(local.cookie).toEqual({ signupToken: "signup-token" });
    } finally {
      getEnv.mockRestore();
    }
  });

  test("an Apple sign-up, which brings no name and no address, is named with two random words, never after Apple", async () => {
    const { service, prepared } = nativeServiceOn();
    const verifier = createOpaqueToken();
    const start = await service.takeNativeSso(await service.startNativeSso("apple", startOf(verifier)));
    if (!start) throw new Error("the start was not stored");
    const handoff = await service.handOffNativeSso(start, async () => ({
      accountId: "apple:000123.abc",
      nickname: "",
    }));
    await service.exchangeNativeSsoCode(codeOf(handoff), verifier);
    expect(prepared.nickname).toMatch(/^[A-Z][a-z]+[A-Z][a-z]+$/);
    expect(prepared.nickname?.toLowerCase()).not.toContain("apple");
  });

  test("an Apple sign-up keeps Apple's refresh token on the new account, for revoking it on removal", async () => {
    const { service, appleTokens } = nativeServiceOn();
    const verifier = createOpaqueToken();
    const code = codeOf(await handOff(service, verifier, "apple:000123.abc", "apple-refresh"));
    await service.exchangeNativeSsoCode(code, verifier);
    expect(appleTokens.get(prepareUserId)).toBe("apple-refresh");
  });

  test("an Apple sign-in replaces the stored token with the newest one; other providers store none", async () => {
    const { service, appleTokens } = nativeServiceOn({ knownAccountId: "apple:000123.abc" });
    const appleVerifier = createOpaqueToken();
    const appleCode = codeOf(await handOff(service, appleVerifier, "apple:000123.abc", "apple-refresh-2"));
    await service.exchangeNativeSsoCode(appleCode, appleVerifier);
    expect(appleTokens.get(user.id)).toBe("apple-refresh-2");
    const { service: googleService, appleTokens: googleTokens } = nativeServiceOn({
      knownAccountId: "ann@example.com",
    });
    const googleVerifier = createOpaqueToken();
    await googleService.exchangeNativeSsoCode(codeOf(await handOff(googleService, googleVerifier)), googleVerifier);
    expect(googleTokens.size).toBe(0);
  });

  test("a provider failure returns to the app as an error, not a code", async () => {
    const { service } = nativeServiceOn();
    const state = await service.startNativeSso("google", startOf(createOpaqueToken()));
    const start = await service.takeNativeSso(state);
    if (!start) throw new Error("the start was not stored");
    const result = await service.handOffNativeSso(start, async () => {
      throw new Error("access_denied");
    });
    expect(result).toEqual({ error: "access_denied" });
  });
});

describe("SignService email codes", () => {
  const serviceWith = ({
    isSent = true,
    mailing = async () => isSent,
  }: {
    isSent?: boolean;
    mailing?: (...mail: unknown[]) => Promise<boolean>;
  }) => {
    const sentTo: string[] = [];
    const userModel = new UserModel();
    Object.defineProperty(userModel, "getAccountId", { value: async () => "ann@client.example.com" });
    Object.defineProperty(userModel, "signCodeOf", {
      value: () => ({
        registerEmailCode: async () => undefined,
        assertDomainSignup: async () => undefined,
        countEmailSend: async () => undefined,
      }),
    });
    Object.defineProperty(userModel, "findIdByAccountId", { value: async () => user.id });
    const userService = new UserService();
    Object.defineProperty(userService, "getPrepareUser", { value: async () => ({ ...user, status: "prepare" }) });
    const service = signServiceOf(userModel, userService);
    Object.defineProperty(service, "masterEmailCode", { value: undefined });
    Object.defineProperty(service, "host", { value: "svc.test" });
    Object.defineProperty(service, "oauthOption", { value: { issuer: "https://svc.test", signinPath: "/login" } });
    Object.defineProperty(service, "emailApi", {
      value: {
        sendVerificationCodeMail: async (to: string) => {
          sentTo.push(to);
          return await mailing();
        },
        sendPasswordResetMail: mailing,
      },
    });
    return { service, sentTo };
  };

  test("a signup code whose mail failed answers the failure", async () => {
    const { service, sentTo } = serviceWith({ isSent: false });
    await expect(service.requestEmailCodeInPrepareUser(user.id)).rejects.toThrow("user.error.emailCodeMailFailed");
    expect(sentTo).toEqual(["ann@client.example.com"]);
    await expect(serviceWith({ isSent: true }).service.requestEmailCodeInPrepareUser(user.id)).resolves.toBeUndefined();
  });

  test("a password-reset code answers the same whether or not its mail left", async () => {
    const { service, sentTo } = serviceWith({ isSent: false });
    await expect(service.requestEmailCodeForResetPassword("ann@client.example.com")).resolves.toBeUndefined();
    expect(sentTo).toEqual(["ann@client.example.com"]);
  });

  test("a password reset answers before its mail server does, and may be asked again once the mail failed", async () => {
    let answerMail: (isSent: boolean) => void = () => undefined;
    let signinUrl: unknown;
    const { service } = serviceWith({
      mailing: async (...mail) => {
        signinUrl = mail[4];
        return await new Promise<boolean>((resolve) => (answerMail = resolve));
      },
    });
    const steps: string[] = [];
    Object.defineProperty(service, "challenge", {
      value: {
        isResetable: async () => true,
        logResetTime: async () => void steps.push("logged"),
        clearResetTime: async () => void steps.push("cleared"),
        setUnconfirmedResetPassword: async () => undefined,
        setResetPassword: async () => void steps.push("password set"),
      },
    });
    await service.requestEmailCodeForResetPassword("ann@client.example.com");
    expect(await service.resetPassword("ann@client.example.com")).toBe(true);
    expect(steps).toEqual(["logged"]);
    expect(signinUrl).toBe("https://svc.test/login");
    answerMail(false);
    await until(() => steps.length === 2);
    expect(steps).toEqual(["logged", "cleared"]);
    expect(await service.resetPassword("ann@client.example.com")).toBe(true);
    answerMail(true);
    await until(() => steps.length === 4);
    expect(steps.slice(2)).toEqual(["logged", "password set"]);
  });
});

describe("SignService password reset mail nobody confirmed", () => {
  const serviceMailing = (sendPasswordResetMail: () => Promise<boolean>) => {
    const userModel = new UserModel();
    Object.defineProperty(userModel, "findIdByAccountId", { value: async () => user.id });
    const service = signServiceOf(userModel);
    const kept: string[] = [];
    Object.defineProperty(service, "host", { value: "svc.test" });
    Object.defineProperty(service, "oauthOption", { value: { issuer: "https://svc.test", signinPath: "/signin" } });
    Object.defineProperty(service, "emailApi", { value: { sendPasswordResetMail } });
    Object.defineProperty(service, "challenge", {
      value: {
        isResetable: async () => true,
        logResetTime: async () => undefined,
        clearResetTime: async () => void kept.push("may ask again"),
        setResetPassword: async () => void kept.push("confirmed"),
        setUnconfirmedResetPassword: async (_userId: string, password: string) => void kept.push(password),
      },
    });
    return { service, kept };
  };

  test("keeps its password good, since the mail may still arrive, and lets the person ask again at once", async () => {
    const mailed: unknown[] = [];
    const { service, kept } = serviceMailing(async (...mail: unknown[]) => {
      mailed.push(mail[1]);
      return false;
    });
    expect(await service.resetPassword("ann@client.example.com")).toBe(true);
    await until(() => kept.length === 2);
    expect(kept).toEqual(["may ask again", String(mailed[0])]);
    expect(mailed).toHaveLength(1);
  });
});

describe("SignService phone sign with a text nobody confirmed", () => {
  const phone = "010-1234-5678";
  const serviceTexting = (knownUserId: string | null, failure: string) => {
    const userModel = new UserModel();
    const codes: string[][] = [];
    Object.defineProperty(userModel, "findIdByPhone", { value: async () => knownUserId });
    Object.defineProperty(userModel, "getUser", { value: async (id: string) => ({ ...user, id }) });
    Object.defineProperty(userModel, "setPhoneInPrepareUser", { value: async () => true });
    const userService = new UserService();
    Object.defineProperty(userService, "openSignup", {
      value: async () => ({ userId: "draft", signupToken: "signup-token" }),
    });
    const service = signServiceOf(userModel, userService);
    Object.defineProperty(service, "settingService", {
      value: { getActiveSetting: async () => ({ resignupDays: 0 }) },
    });
    Object.defineProperty(service, "masterPhones", { value: [] });
    Object.defineProperty(service, "challenge", { value: { takeSendSlot: async () => true } });
    Object.defineProperty(service, "codes", {
      value: { registerPhoneCode: async (...code: string[]) => void codes.push(code) },
    });
    Object.defineProperty(service, "transaction", { value: async (run: () => Promise<unknown>) => await run() });
    Object.defineProperty(service, "purpleApi", {
      value: {
        sendPhoneCode: async () => {
          throw new Err(failure, undefined, { statusCode: 500 });
        },
      },
    });
    return { service, codes };
  };

  test("hands a new number its sign-up, and sends a known one on to its code, which a late text brings", async () => {
    const signup = serviceTexting(null, "util.error.textUnanswered");
    expect(await signup.service.startPhoneSign(phone, "sign")).toMatchObject({ signupToken: "signup-token" });
    expect(signup.codes.map(([userId]) => userId)).toEqual(["draft"]);
    const signin = serviceTexting(user.id, "util.error.textUnanswered");
    expect(await signin.service.startPhoneSign(phone, "sign")).toBeNull();
    expect(signin.codes.map(([userId]) => userId)).toEqual([user.id]);
  });

  test("says so when no text went, and when a code is asked for again beside its field", async () => {
    for (const knownUserId of [null, user.id])
      await expect(
        serviceTexting(knownUserId, "util.error.textNotSent").service.startPhoneSign(phone, "sign"),
      ).rejects.toThrow("util.error.textNotSent");
    const { service } = serviceTexting(user.id, "util.error.textUnanswered");
    await expect(service.requestPhoneCodeForSignin(phone, "sign")).rejects.toThrow("util.error.textUnanswered");
  });
});

describe("SignService store review emails", () => {
  const reviewEmail = "review.office@client.example.com";
  const reviewCode = String(100_000 + Math.floor(Math.random() * 900_000));
  const serviceMailing = (accountId: string, configured: { emails?: readonly string[]; code?: string }) => {
    const registered: string[] = [];
    const mailed: string[] = [];
    const userModel = new UserModel();
    Object.defineProperty(userModel, "getAccountId", { value: async () => accountId });
    Object.defineProperty(userModel, "findIdByAccountId", { value: async () => user.id });
    Object.defineProperty(userModel, "getActiveUser", { value: async () => user });
    Object.defineProperty(userModel, "signCodeOf", {
      value: () => ({
        registerEmailCode: async (_userId: string, _accountId: string, emailCode: string) => {
          registered.push(emailCode);
        },
        assertDomainSignup: async () => undefined,
        countEmailSend: async () => undefined,
      }),
    });
    const userService = new UserService();
    Object.defineProperty(userService, "getPrepareUser", { value: async () => ({ ...user, status: "prepare" }) });
    const service = signServiceOf(userModel, userService);
    Object.defineProperty(service, "masterEmailCode", { value: undefined });
    Object.defineProperty(service, "storeReviewEmails", { value: configured.emails ?? [] });
    Object.defineProperty(service, "storeReviewEmailCode", { value: configured.code });
    Object.defineProperty(service, "host", { value: "svc.test" });
    Object.defineProperty(service, "emailApi", {
      value: {
        sendVerificationCodeMail: async (to: string) => {
          mailed.push(to);
          return true;
        },
      },
    });
    return { service, registered, mailed };
  };

  test("a listed address signs up with the fixed code and is never mailed", async () => {
    const { service, registered, mailed } = serviceMailing("Review.Office@client.example.com", {
      emails: [reviewEmail],
      code: reviewCode,
    });
    await service.requestEmailCodeInPrepareUser(user.id);
    expect([registered, mailed]).toEqual([[reviewCode], []]);
  });

  test("a listed address is mailed a fresh code for a password reset or as an added address", async () => {
    const configured = { emails: [reviewEmail], code: reviewCode };
    const reset = serviceMailing(reviewEmail, configured);
    await reset.service.requestEmailCodeForResetPassword(reviewEmail);
    const added = serviceMailing(reviewEmail, configured);
    await added.service.requestEmailCodeInActiveUser(user.id, reviewEmail);
    for (const { registered, mailed } of [reset, added]) {
      expect(registered).toHaveLength(1);
      expect(registered[0]).not.toBe(reviewCode);
      expect(mailed).toEqual([reviewEmail]);
    }
  });

  test("every other address, and a listed one without a code, is mailed a fresh sign-up code", async () => {
    for (const [accountId, configured] of [
      ["ann@client.example.com", { emails: [reviewEmail], code: reviewCode }],
      [reviewEmail, { emails: [reviewEmail] }],
    ] as const) {
      const { service, registered, mailed } = serviceMailing(accountId, configured);
      await service.requestEmailCodeInPrepareUser(user.id);
      expect(registered).toHaveLength(1);
      expect(registered[0]).not.toBe(reviewCode);
      expect(mailed).toEqual([accountId]);
    }
  });
});

describe("SignService password sign-in", () => {
  const serviceFindingAccount = (stored: { id: string; password?: string } | null) => {
    const failed: string[] = [];
    const userModel = new UserModel();
    Object.defineProperty(userModel, "findIdByAccountId", { value: async () => null });
    Object.defineProperty(userModel, "findByAccountId", { value: async () => stored });
    Object.defineProperty(userModel, "signChallenge", {
      value: {
        takeSigninTry: async (accountId: string) => ({
          accountId,
          ip: null,
          callerTries: 1,
          accountTries: 1,
          lock: null,
        }),
        failSignin: ({ accountId }: { accountId: string }) => {
          failed.push(accountId);
        },
      },
    });
    return { service: signServiceOf(userModel), failed };
  };

  test("an unknown account and one without a password each still pay for one bcrypt verify", async () => {
    for (const stored of [null, { id: user.id }]) {
      const { service, failed } = serviceFindingAccount(stored);
      const verify = spyOn(Bun.password, "verify");
      try {
        await expect(service.signinWithPassword("ann@client.example.com", "guess", {} as never)).rejects.toThrow(
          "user.error.invalidCredentials",
        );
        expect(verify).toHaveBeenCalledTimes(1);
      } finally {
        verify.mockRestore();
      }
      expect(failed).toEqual(["ann@client.example.com"]);
    }
  });
});

describe("SignService master phones", () => {
  const phone = "010-9999-0005";
  const masterPhoneCode = String(1_000_000 + Math.floor(Math.random() * 9_000_000));
  const serviceTexting = () => {
    const registered: string[] = [];
    const texted: string[] = [];
    const userModel = new UserModel();
    Object.defineProperty(userModel, "findIdByPhone", { value: async () => user.id });
    Object.defineProperty(userModel, "getUser", { value: async () => user });
    Object.defineProperty(userModel, "signChallenge", { value: { takeSendSlot: async () => true } });
    Object.defineProperty(userModel, "signCodeOf", {
      value: () => ({
        registerPhoneCode: async (_userId: string, _phone: string, _purpose: string, phoneCode: string) => {
          registered.push(phoneCode);
        },
      }),
    });
    const service = signServiceOf(userModel);
    Object.defineProperty(service, "masterPhones", { value: [phone] });
    Object.defineProperty(service, "masterPhoneCode", { value: masterPhoneCode });
    Object.defineProperty(service, "purpleApi", {
      value: {
        sendPhoneCode: async (to: string) => {
          texted.push(to);
        },
      },
    });
    return { service, registered, texted };
  };
  const inEnv = (environment: "testing" | "main" | "develop", operationMode: "local" | "cloud" | "edge") =>
    spyOn(base, "getEnv").mockReturnValue({ ...base.getEnv(), environment, operationMode });

  test("a master number takes the fixed code and no text only in a local or testing run", async () => {
    for (const [environment, operationMode] of [
      ["testing", "cloud"],
      ["main", "local"],
    ] as const) {
      const getEnv = inEnv(environment, operationMode);
      try {
        const { service, registered, texted } = serviceTexting();
        await service.requestPhoneCodeForSignin(phone, "hash");
        expect([registered, texted]).toEqual([[masterPhoneCode], []]);
      } finally {
        getEnv.mockRestore();
      }
    }
  });

  test("a master number is texted a fresh code like any other on a deployed server", async () => {
    for (const [environment, operationMode] of [
      ["main", "cloud"],
      ["develop", "edge"],
    ] as const) {
      const getEnv = inEnv(environment, operationMode);
      try {
        const { service, registered, texted } = serviceTexting();
        await service.requestPhoneCodeForSignin(phone, "hash");
        expect(registered).toHaveLength(1);
        expect(registered[0]).not.toBe(masterPhoneCode);
        expect(texted).toEqual([phone]);
        expect(SignService.honoursMasterPhones()).toBe(false);
      } finally {
        getEnv.mockRestore();
      }
    }
  });
});

describe("SignService without a mailer", () => {
  const warningsOf = ({
    operationMode = "local",
    environment = "local",
    activateVerifies = ["email", "google"],
    mailer = false,
    code,
  }: {
    operationMode?: string;
    environment?: string;
    activateVerifies?: string[];
    mailer?: boolean;
    code?: string;
  } = {}) => {
    const warnings: string[] = [];
    const service = signServiceOf(new UserModel());
    const env = { ...base.getEnv(), operationMode, environment } as ReturnType<typeof base.getEnv>;
    const getEnv = spyOn(base, "getEnv").mockReturnValue(env);
    Object.defineProperty(service, "masterPhones", { value: [] });
    Object.defineProperty(service, "storeReviewEmails", { value: [] });
    Object.defineProperty(service, "masterEmailCode", { value: code });
    Object.defineProperty(service, "signupPolicy", { value: { activateVerifies, idlessActivateVerifies: [] } });
    Object.defineProperty(service, "emailApi", { value: { configured: mailer } });
    Object.defineProperty(service, "logger", { value: { warn: (text: string) => void warnings.push(text) } });
    try {
      service.onInit();
    } finally {
      getEnv.mockRestore();
    }
    return warnings;
  };

  test("says at a local start that a sign-up by email cannot be finished, and how it can", () => {
    const [warning = ""] = warningsOf();
    for (const way of ["mailer", "MASTER_EMAILCODE", "signup.activateVerifies"]) expect(warning).toContain(way);
  });

  test("stays quiet where a code can reach the person, where none is asked for, and on a deployed server", () => {
    expect(warningsOf({ mailer: true })).toEqual([]);
    expect(warningsOf({ code: "135790" })).toEqual([]);
    expect(warningsOf({ activateVerifies: [] })).toEqual([]);
    expect(warningsOf({ activateVerifies: ["google"] })).toEqual([]);
    expect(warningsOf({ environment: "testing" })).toEqual([]);
    expect(warningsOf({ operationMode: "cloud", environment: "main" })).toEqual([]);
  });
});

describe("SignService store review phone", () => {
  const reviewPhone = "010-0000-0425";
  const reviewCode = String(100_000 + Math.floor(Math.random() * 900_000));
  const serviceTexting = (configured: { phone?: string; code?: string }, { isPhoneTaken = true } = {}) => {
    const registered: string[] = [];
    const texted: string[] = [];
    const userModel = new UserModel();
    Object.defineProperty(userModel, "findIdByPhone", { value: async () => (isPhoneTaken ? user.id : null) });
    Object.defineProperty(userModel, "getUser", { value: async () => user });
    Object.defineProperty(userModel, "signChallenge", { value: { takeSendSlot: async () => true } });
    Object.defineProperty(userModel, "signCodeOf", {
      value: () => ({
        registerPhoneCode: async (_userId: string, _phone: string, _purpose: string, phoneCode: string) => {
          registered.push(phoneCode);
        },
      }),
    });
    const userService = new UserService();
    Object.defineProperty(userService, "getActiveUser", { value: async () => user });
    const service = signServiceOf(userModel, userService);
    Object.defineProperty(service, "masterPhones", { value: [] });
    Object.defineProperty(service, "masterPhoneCode", { value: undefined });
    Object.defineProperty(service, "storeReviewPhone", { value: configured.phone });
    Object.defineProperty(service, "storeReviewPhoneCode", { value: configured.code });
    Object.defineProperty(service, "purpleApi", {
      value: {
        sendPhoneCode: async (to: string) => {
          texted.push(to);
        },
      },
    });
    return { service, registered, texted };
  };
  const onDeployedServer = () =>
    spyOn(base, "getEnv").mockReturnValue({ ...base.getEnv(), environment: "main", operationMode: "cloud" });

  test("the configured review number takes its fixed code and no text on a deployed server", async () => {
    const getEnv = onDeployedServer();
    try {
      const { service, registered, texted } = serviceTexting({ phone: reviewPhone, code: reviewCode });
      await service.requestPhoneCodeForSignin(reviewPhone, "hash");
      expect([registered, texted]).toEqual([[reviewCode], []]);
    } finally {
      getEnv.mockRestore();
    }
  });

  test("moving an account onto the review number still texts it a fresh code", async () => {
    const getEnv = onDeployedServer();
    try {
      const { service, registered, texted } = serviceTexting(
        { phone: reviewPhone, code: reviewCode },
        { isPhoneTaken: false },
      );
      await service.requestPhoneCodeForChangePhone(user.id, reviewPhone, "hash");
      expect(registered).toHaveLength(1);
      expect(registered[0]).not.toBe(reviewCode);
      expect(texted).toEqual([reviewPhone]);
    } finally {
      getEnv.mockRestore();
    }
  });

  test("every other number, and the review number without a code, is texted a fresh code", async () => {
    const getEnv = onDeployedServer();
    try {
      for (const [configured, phone] of [
        [{ phone: reviewPhone, code: reviewCode }, "010-9999-0006"],
        [{ phone: reviewPhone }, reviewPhone],
      ] as const) {
        const { service, registered, texted } = serviceTexting(configured);
        await service.requestPhoneCodeForSignin(phone, "hash");
        expect(registered).toHaveLength(1);
        expect(registered[0]).not.toBe(reviewCode);
        expect(texted).toEqual([phone]);
      }
    } finally {
      getEnv.mockRestore();
    }
  });
});
