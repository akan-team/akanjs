import { afterEach, beforeAll, describe, expect, it, setSystemTime, spyOn } from "bun:test";
import * as adminSpec from "@libs/shared/lib/admin/admin.signal.spec";
import * as fileSpec from "@libs/shared/lib/file/file.signal.spec";
import * as userSpec from "@libs/shared/lib/user/user.signal.spec";
import { adminRefreshTokenKey, DepartedMembers, SsoProvider, userRefreshTokenKey } from "@libs/shared/srvkit";
import { hashToken } from "@libs/util/srvkit";
import { dayjs, getApiPrefix } from "akanjs/base";
import { authTokenKey, sessionTokenContract } from "akanjs/common";
import type { Account } from "akanjs/fetch";
import { OAuthPkce } from "akanjs/server";
import {
  configureSignalTest,
  getLiveService,
  getOrSetupSignalTestFetch,
  runInternal,
  sample,
  until,
} from "akanjs/test";

import * as cnst from "../cnst";
import type * as option from "../option";
import type * as srv from "../srv";
import type { fetch as sharedFetch } from "../useServer";

//? The harness sends no mail, but the mail adaptor still refuses a server that names no mailer, as it does deployed.
configureSignalTest({
  holdJobs: true,
  env: {
    mailer: { address: "smtp.invalid", auth: { user: "sender@smtp.invalid", pass: "" } },
  } satisfies option.ModulesOptions,
});

//? One address signs up more people here than a minute allows it; `callBudget.signal.test.ts` tests the budgets.
process.env.AKAN_RATE_LIMIT = "off";

const decodeJwtPayload = <Payload>(jwt: string): Payload => {
  return JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString()) as Payload;
};

//? The admin system initializes once per process, so every suite shares the first admin agent.
let adminAgentLoad: Promise<adminSpec.AdminAgent> | undefined;
const adminAgentOnce = async () => {
  adminAgentLoad ??= adminSpec.getAdminAgentWithInitialize();
  return await adminAgentLoad;
};

//? The end is taken a moment before the token is signed, and the clock's second may turn in between.
const lifetimeOf = ({ exp, iat }: { exp: number; iat: number }) => Math.round((exp - iat) / 60) * 60;

//? Imported after the harness boots: a value import of the module tree before it sets PORT pins fetch to 8282.
const liveUserService = async (agent: userSpec.UserAgent) => {
  const { UserService } = await import("./user.service");
  const original = UserService.prototype.getAccountId;
  const reached: { service?: srv.UserService } = {};
  UserService.prototype.getAccountId = async function (this: srv.UserService, ...args) {
    reached.service = this;
    return await original.apply(this, args);
  } as typeof original;
  try {
    await agent.fetch.myAccountId();
  } finally {
    UserService.prototype.getAccountId = original;
  }
  if (!reached.service) throw new Error("the live user service was not reached");
  return reached.service;
};

describe("User Signal", () => {
  describe("User Service", () => {
    let userAgent: userSpec.UserAgent;
    let user: cnst.User;
    beforeAll(async () => {});

    it("can create user with password", async () => {
      userAgent = await userSpec.getUserAgentWithPassword();
      user = userAgent.user;
      expect(user.status).toBe("active");
    });

    it("can refresh user jwt with refresh token rotation", async () => {
      const decodedJwt = decodeJwtPayload<Account<{ self?: { id: string } }> & { exp?: number; tokenType?: string }>(
        userAgent.accessToken.jwt,
      );
      expect(decodedJwt.self).toBeTruthy();
      expect(decodedJwt.exp).toBeTruthy();
      expect(decodedJwt.tokenType).toBe("access");
      expect(userAgent.accessToken.refreshToken).toBeTruthy();

      const refreshedToken = await userAgent.fetch.refreshJwt(userAgent.accessToken.refreshToken);
      expect(refreshedToken.jwt).toBeTruthy();
      expect(refreshedToken.refreshToken).toBeTruthy();
      expect(refreshedToken.refreshToken).not.toBe(userAgent.accessToken.refreshToken);

      // A browser racing itself inside the grace gets a sibling session, not a sign-out everywhere; the reuse past the
      // grace is pinned in user.service.test.ts.
      const sibling = await userAgent.fetch.refreshJwt(userAgent.accessToken.refreshToken);
      expect(sibling.refreshToken).toBeTruthy();
      expect((await userAgent.fetch.refreshJwt(refreshedToken.refreshToken)).jwt).toBeTruthy();
    });

    it("answers a refresh again an hour later when it names the same attempt, and ends the account's sessions when not", async () => {
      const agent = await userSpec.getUserAgentWithPassword();
      const refreshIn = async (minutes: number, refreshToken: string | null, attemptId?: string) => {
        setSystemTime(dayjs().add(minutes, "minute").toDate());
        try {
          return (await agent.fetch.refreshJwt(refreshToken, attemptId)).refreshToken ?? null;
        } finally {
          setSystemTime();
        }
      };
      const held = agent.accessToken.refreshToken ?? null;
      await refreshIn(0, held, "phone-attempt");
      const renewed = await refreshIn(60, held, "phone-attempt");
      const next = await refreshIn(70, renewed, "phone-attempt-2");
      await expect(refreshIn(80, held, "phone-attempt")).rejects.toThrow("shared.error.refreshTokenReuseDetected");
      await expect(refreshIn(80, next, "phone-attempt-3")).rejects.toThrow("shared.error.revokedRefreshToken");
    });
  });
});

describe("User Credentials", () => {
  let fetch: typeof sharedFetch;
  let adminAgent: adminSpec.AdminAgent;
  const signupWithPassword = async (accountId: string, password: string) => {
    const { userId, signupToken } = await fetch.generatePrepareUser(null);
    await fetch.setAccountIdInPrepareUser(userId, accountId, signupToken);
    await fetch.requestEmailCodeInPrepareUser(userId, signupToken);
    await fetch.verifyEmailInPrepareUser(userId, userSpec.testEmailCode, signupToken);
    await fetch.setPasswordInPrepareUser(userId, accountId, password, signupToken);
    await fetch.activateUser(userId, signupToken);
    return userId;
  };
  beforeAll(async () => {
    fetch = await getOrSetupSignalTestFetch<typeof sharedFetch>();
    adminAgent = await adminAgentOnce();
  });

  it("keeps the current password working after someone asks for a reset", async () => {
    const accountId = userSpec.testEmail();
    const password = sample.string({ length: 12 });
    await signupWithPassword(accountId, password);
    await fetch.resetPassword(accountId).catch(() => false);
    const accessToken = await fetch.signinWithPassword(accountId, password);
    expect(accessToken.jwt).toBeTruthy();
  });

  it("answers an unknown account and a wrong password alike, and locks after ten misses", async () => {
    const accountId = userSpec.testEmail();
    const password = sample.string({ length: 12 });
    await signupWithPassword(accountId, password);
    await expect(fetch.signinWithPassword(userSpec.testEmail(), password)).rejects.toThrow(/invalidCredentials/);
    for (let miss = 0; miss < 10; miss++)
      await expect(fetch.signinWithPassword(accountId, "wrong-password")).rejects.toThrow(/invalidCredentials/);
    await expect(fetch.signinWithPassword(accountId, password)).rejects.toThrow(/tooManySigninAttempts/);
  });

  //? Not `expect(...).rejects`: bun:test waits for it synchronously, so the callers of a Promise.all would take turns.
  const missFrom = async (caller: typeof sharedFetch, accountId: string, missNum = 10) => {
    for (let miss = 0; miss < missNum; miss++) {
      const refusal = await caller
        .signinWithPassword(accountId, "wrong-password")
        .catch((error: Error) => error.message);
      expect(refusal).toMatch(/invalidCredentials/);
    }
  };

  it("locks password sign-in per caller address, so a stranger's misses leave the owner's address open", async () => {
    const accountId = userSpec.testEmail();
    const password = sample.string({ length: 12 });
    await signupWithPassword(accountId, password);
    const stranger = fetch.clone() as typeof sharedFetch;
    await missFrom(stranger, accountId);
    await expect(stranger.signinWithPassword(accountId, password)).rejects.toThrow(/tooManySigninAttempts/);
    expect((await (fetch.clone() as typeof sharedFetch).signinWithPassword(accountId, password)).jwt).toBeTruthy();
  });

  //? Fifty bcrypt verifies take about five seconds, the default limit of a test.
  it("locks every address at the account cap, and leaves sign-token sign-in open", async () => {
    const accountId = userSpec.testEmail();
    const password = sample.string({ length: 12 });
    const userId = await signupWithPassword(accountId, password);
    await Promise.all(Array.from({ length: 5 }, () => missFrom(fetch.clone() as typeof sharedFetch, accountId)));
    const owner = fetch.clone() as typeof sharedFetch;
    await expect(owner.signinWithPassword(accountId, password)).rejects.toThrow(/tooManySigninAttempts/);
    const userService = await liveUserService(await userSpec.getUserAgentWithPassword());
    const signToken = await userService.userModel.signChallenge.setSignToken(userId, "signin");
    expect((await owner.signinWithSignToken(signToken)).jwt).toBeTruthy();
  }, 20_000);

  const lockAccount = async (accountId: string) => {
    const strangers = Array.from({ length: 5 }, () => fetch.clone() as typeof sharedFetch);
    await Promise.all(strangers.map((stranger) => missFrom(stranger, accountId)));
    return strangers[0] as typeof sharedFetch;
  };

  it("opens the account cap when a mailbox reset completes, not when one is asked or its code checked", async () => {
    const accountId = userSpec.testEmail();
    const password = sample.string({ length: 12 });
    await signupWithPassword(accountId, password);
    const stranger = await lockAccount(accountId);
    const owner = fetch.clone() as typeof sharedFetch;
    await stranger.requestEmailCodeForResetPassword(accountId);
    await expect(owner.signinWithPassword(accountId, password)).rejects.toThrow(/tooManySigninAttempts/);
    const signToken = await owner.verifyEmailCodeForResetPassword(accountId, userSpec.testEmailCode ?? "");
    await expect(owner.signinWithPassword(accountId, password)).rejects.toThrow(/tooManySigninAttempts/);
    const nextPassword = sample.string({ length: 12 });
    expect(await owner.resetPasswordWithSignToken(accountId, nextPassword, signToken)).toBe(true);
    expect((await owner.signinWithPassword(accountId, nextPassword)).jwt).toBeTruthy();
    await expect(stranger.signinWithPassword(accountId, nextPassword)).rejects.toThrow(/tooManySigninAttempts/);
  });

  it("keeps the device that changed the password signed in and ends every other", async () => {
    const accountId = userSpec.testEmail();
    const [password, nextPassword] = [sample.string({ length: 12 }), sample.string({ length: 12 })];
    await signupWithPassword(accountId, password);
    const signInAgain = async () => {
      const device = fetch.clone() as typeof sharedFetch;
      const accessToken = await device.signinWithPassword(accountId, password);
      return { accessToken, fetch: device.clone({ jwt: accessToken.jwt }) as typeof sharedFetch };
    };
    const [here, elsewhere] = [await signInAgain(), await signInAgain()];
    expect(await here.fetch.changePassword(nextPassword, password)).toBe(true);
    expect(await here.fetch.myAccountId()).toBe(accountId);
    expect((await here.fetch.refreshJwt(here.accessToken.refreshToken ?? null)).jwt).toBeTruthy();
    await expect(elsewhere.fetch.myAccountId()).rejects.toThrow(/noAuthenticationAccount/);
    await expect(elsewhere.fetch.refreshJwt(elsewhere.accessToken.refreshToken ?? null)).rejects.toThrow(
      /RefreshToken/,
    );
    expect((await (fetch.clone() as typeof sharedFetch).signinWithPassword(accountId, nextPassword)).jwt).toBeTruthy();
  });

  it("lets the mailed temporary password through the account cap, but not from an address locked on its own", async () => {
    const accountId = userSpec.testEmail();
    const password = sample.string({ length: 12 });
    const userId = await signupWithPassword(accountId, password);
    const stranger = await lockAccount(accountId);
    const owner = fetch.clone() as typeof sharedFetch;
    const userService = await liveUserService(await userSpec.getUserAgentWithPassword());
    const mailed = sample.string({ length: 16 });
    await userService.userModel.signChallenge.setResetPassword(userId, mailed);
    await expect(owner.signinWithPassword(accountId, password)).rejects.toThrow(/tooManySigninAttempts/);
    await expect(stranger.signinWithPassword(accountId, mailed)).rejects.toThrow(/tooManySigninAttempts/);
    expect((await owner.signinWithPassword(accountId, mailed)).jwt).toBeTruthy();
    expect((await (fetch.clone() as typeof sharedFetch).signinWithPassword(accountId, mailed)).jwt).toBeTruthy();
  });

  it("resets a dormant member's password by code and by temporary password, and a restricted member's by neither", async () => {
    const userService = getLiveService<srv.UserService>("user");
    const { userModel } = userService;
    const accountId = userSpec.testEmail();
    const userId = await signupWithPassword(accountId, sample.string({ length: 12 }));
    await userService.dormantUser(userId);
    const mailed = sample.string({ length: 16 });
    await userModel.signChallenge.setResetPassword(userId, mailed);
    expect((await fetch.signinWithPassword(accountId, mailed)).jwt).toBeTruthy();
    await fetch.resetPassword(accountId);
    expect(await userModel.signChallenge.isResetable(userId)).toBe(false);
    await fetch.requestEmailCodeForResetPassword(accountId);
    const signToken = await fetch.verifyEmailCodeForResetPassword(accountId, userSpec.testEmailCode ?? "");
    const nextPassword = sample.string({ length: 12 });
    expect(await fetch.resetPasswordWithSignToken(accountId, nextPassword, signToken)).toBe(true);
    expect((await fetch.signinWithPassword(accountId, nextPassword)).jwt).toBeTruthy();

    await adminAgent.fetch.restrictUser(userId, "spam", dayjs().add(1, "day"));
    await fetch.requestEmailCodeForResetPassword(accountId);
    await expect(fetch.verifyEmailCodeForResetPassword(accountId, userSpec.testEmailCode ?? "")).rejects.toThrow(
      /invalidEmailCode/,
    );
  });

  const mailboxName = () => `Fold${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const storedIdsOf = async (userService: srv.UserService, userId: string) => {
    const stored = (await userService.userModel.User.pickById(userId, { accountId: true, foldedAccountId: true })) as {
      accountId?: string | null;
      foldedAccountId?: string | null;
    };
    return { accountId: stored.accountId ?? null, foldedAccountId: stored.foldedAccountId ?? null };
  };

  it("stores the folded account ID wherever an account ID is set, and a draft loses it with the ID", async () => {
    const userService = await liveUserService(await userSpec.getUserAgentWithPassword());
    const name = mailboxName();
    const folded = name.toLowerCase();
    const userId = await signupWithPassword(`${name}@signup.test`, sample.string({ length: 12 }));
    expect(await storedIdsOf(userService, userId)).toEqual({
      accountId: `${folded}@signup.test`,
      foldedAccountId: `${folded}@signup.test`,
    });
    await userService.setAccountId(userId, `${name}.Moved@GoogleMail.com`);
    expect((await storedIdsOf(userService, userId)).foldedAccountId).toBe(`${folded}moved@gmail.com`);

    const provided = await fetch.generatePrepareUser(null);
    await userService.userModel.setSsoInPrepareUser(provided.userId, `${name}+work@gmail.com`, "google");
    expect((await storedIdsOf(userService, provided.userId)).foldedAccountId).toBe(`${folded}@gmail.com`);
    const typed = await fetch.generatePrepareUser(null);
    await userService.userModel.setAccountIdInPrepareUser(typed.userId, `${name}+work@gmail.com`);
    expect(await storedIdsOf(userService, provided.userId)).toEqual({ accountId: null, foldedAccountId: null });
    expect((await storedIdsOf(userService, typed.userId)).foldedAccountId).toBe(`${folded}@gmail.com`);
  });

  it("keeps a `+tag` its own account while `signup.oneAccountPerMailbox` is unset, but never a capital", async () => {
    const userService = await liveUserService(await userSpec.getUserAgentWithPassword());
    expect(userService.signupPolicy.oneAccountPerMailbox).toBe(false);
    const name = mailboxName();
    expect(await signupWithPassword(`${name}@signup.test`, sample.string({ length: 12 }))).toBeTruthy();
    expect(await signupWithPassword(`${name}+work@signup.test`, sample.string({ length: 12 }))).toBeTruthy();
    await expect(fetch.generatePrepareUserWithAccountId(`${name.toLowerCase()}@signup.test`, false)).rejects.toThrow(
      /accountIdAlreadyExists/,
    );
  });

  it("refuses another spelling of a live account's mailbox once an app asks for one account each", async () => {
    const userService = await liveUserService(await userSpec.getUserAgentWithPassword());
    const name = mailboxName();
    const early = await fetch.generatePrepareUserWithAccountId(`${name}+early@signup.test`, true);
    await fetch.verifyEmailInPrepareUser(early.userId, userSpec.testEmailCode, early.signupToken);
    await signupWithPassword(`${name}@signup.test`, sample.string({ length: 12 }));
    userService.signupPolicy.oneAccountPerMailbox = true;
    try {
      await expect(fetch.generatePrepareUserWithAccountId(`${name}+work@signup.test`, false)).rejects.toThrow(
        /accountIdInOtherSpelling/,
      );
      await expect(fetch.activateUser(early.userId, early.signupToken)).rejects.toThrow(/accountIdInOtherSpelling/);
    } finally {
      userService.signupPolicy.oneAccountPerMailbox = false;
    }
  });

  it("answers a reset for an unknown account, or one asked again within three minutes, as sent", async () => {
    expect(await fetch.resetPassword(userSpec.testEmail())).toBe(true);
    const accountId = userSpec.testEmail();
    await signupWithPassword(accountId, sample.string({ length: 12 }));
    expect(await fetch.resetPassword(accountId)).toBe(true);
    expect(await fetch.resetPassword(accountId)).toBe(true);
  });

  it("rehashes a password stored before hashing at its first sign-in, and keeps the sessions it had", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const userService = await liveUserService(agent);
    const accountId = (await agent.fetch.myAccountId()) ?? "";
    const legacy = "old-1";
    await userService.userModel.User.updateOne({ id: agent.user.id }, { password: legacy, verifies: ["email"] });
    expect((await fetch.signinWithPassword(accountId, legacy)).jwt).toBeTruthy();
    const { password } = (await userService.userModel.User.pickById(agent.user.id, { password: true })) as {
      password?: string;
    };
    expect(password).toMatch(/^\$2[abxy]?\$\d{2}\$/);
    expect((await agent.fetch.getSelf())?.verifies).toContain("password");
    expect((await fetch.signinWithPassword(accountId, legacy)).jwt).toBeTruthy();
  });

  it("ends a user's sessions when an admin takes a role away", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    await adminAgent.fetch.addUserRole(agent.user.id, "business");
    expect((await agent.fetch.getSelf())?.id).toBe(agent.user.id);
    expect((await adminAgent.fetch.subUserRole(agent.user.id, "business")).roles).not.toContain("business");
    expect(await agent.fetch.getSelf()).toBeNull();
  });

  //? Re-signs a person's token for the same live session with a `client_id`, the claim the OAuth server gives an agent.
  const agentFetchOf = async (userService: srv.UserService, jwt: string) => {
    const { self, selfSid, me, meSid, sid } = decodeJwtPayload<{
      self?: unknown;
      selfSid?: string;
      me?: unknown;
      meSid?: string;
      sid: string;
    }>(jwt);
    const { jwt: agentJwt } = await userService.securityService.signAccessToken(
      { self, selfSid, me, meSid, client_id: `agent-${crypto.randomUUID()}` },
      { sid, jti: crypto.randomUUID() },
    );
    return fetch.clone({ jwt: agentJwt }) as typeof sharedFetch;
  };

  it("refuses an agent's token at every credential change, the operator's own included", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const userService = await liveUserService(agent);
    const accountId = await agent.fetch.myAccountId();
    const refusedAsAgent = /Person|noAuthenticationAccount/;
    const newPassword = sample.string({ length: 12 });
    await expect(agent.fetch.setPasswordWithSignToken(newPassword, "unissued")).rejects.toThrow(/invalidSignToken/);
    const userAgentFetch = await agentFetchOf(userService, agent.accessToken.jwt);
    await expect(userAgentFetch.setPasswordWithSignToken(newPassword, "unissued")).rejects.toThrow(refusedAsAgent);

    const operatorAgentFetch = await agentFetchOf(userService, adminAgent.accessToken.jwt);
    await expect(operatorAgentFetch.setPasswordByAdmin(agent.user.id, newPassword)).rejects.toThrow(refusedAsAgent);
    await expect(operatorAgentFetch.setPhoneByAdmin(agent.user.id, "010-9999-0004")).rejects.toThrow(refusedAsAgent);
    await expect(operatorAgentFetch.setAccountIdByAdmin(agent.user.id, userSpec.testEmail())).rejects.toThrow(
      refusedAsAgent,
    );
    await expect(operatorAgentFetch.getAccessTokenByAdmin(agent.user.id)).rejects.toThrow(refusedAsAgent);
    expect(await agent.fetch.myAccountId()).toBe(accountId);
    await expect(fetch.signinWithPassword(accountId ?? "", newPassword)).rejects.toThrow(/invalidCredentials/);
  });

  it("refuses an agent's token at removing its own user, while the person still can", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const userService = await liveUserService(agent);
    const userAgentFetch = await agentFetchOf(userService, agent.accessToken.jwt);
    await expect(userAgentFetch.removeUser(agent.user.id)).rejects.toThrow(/Person|noAuthenticationAccount/);
    expect((await agent.fetch.getSelf())?.id).toBe(agent.user.id);
    expect((await agent.fetch.removeUser(agent.user.id)).id).toBe(agent.user.id);
  });

  it("refuses a sign-up that proved no identity", async () => {
    const accountId = userSpec.testEmail();
    const { userId, signupToken } = await fetch.generatePrepareUser(null);
    await fetch.setAccountIdInPrepareUser(userId, accountId, signupToken);
    await fetch.setPasswordInPrepareUser(userId, accountId, sample.string({ length: 12 }), signupToken);
    await expect(fetch.activateUser(userId, signupToken)).rejects.toThrow(/signupNotVerified/);
    await fetch.requestEmailCodeInPrepareUser(userId, signupToken);
    await fetch.verifyEmailInPrepareUser(userId, userSpec.testEmailCode, signupToken);
    expect((await fetch.activateUser(userId, signupToken)).jwt).toBeTruthy();
  });

  it("keeps a restricted account out until the restriction ends or is released", async () => {
    const accountId = userSpec.testEmail();
    const password = sample.string({ length: 12 });
    const userId = await signupWithPassword(accountId, password);
    expect((await adminAgent.fetch.restrictUser(userId, "spam", dayjs().add(1, "day"))).status).toBe("restricted");
    expect((await fetch.user(userId)).status).toBe("restricted");
    await expect(fetch.signinWithPassword(accountId, password)).rejects.toThrow(/userRestricted/);
    expect((await adminAgent.fetch.releaseUser(userId)).status).toBe("active");
    expect(await adminAgent.fetch.getRestrictInfo(userId)).toBeFalsy();
    expect((await fetch.signinWithPassword(accountId, password)).jwt).toBeTruthy();

    await adminAgent.fetch.restrictUser(userId, "spam", dayjs().subtract(1, "minute"));
    expect((await fetch.signinWithPassword(accountId, password)).jwt).toBeTruthy();
    expect((await fetch.user(userId)).status).toBe("active");
  });

  it("releases a restriction that has ended although nobody signs in, and only that one", async () => {
    const endedId = await signupWithPassword(userSpec.testEmail(), sample.string({ length: 12 }));
    const runningId = await signupWithPassword(userSpec.testEmail(), sample.string({ length: 12 }));
    const [accountId, password] = [userSpec.testEmail(), sample.string({ length: 12 })];
    const endlessId = await signupWithPassword(accountId, password);
    await adminAgent.fetch.restrictUser(endedId, "spam", dayjs().subtract(1, "minute"));
    await adminAgent.fetch.restrictUser(runningId, "spam", dayjs().add(1, "day"));
    await adminAgent.fetch.restrictUser(endlessId, "threats", null);
    expect((await fetch.user(endedId)).status).toBe("restricted");
    await runInternal("user", "releaseExpiredRestrictions");
    expect((await fetch.user(endedId)).status).toBe("active");
    expect((await fetch.user(runningId)).status).toBe("restricted");
    expect((await fetch.user(endlessId)).status).toBe("restricted");
    const endless = await adminAgent.fetch.getRestrictInfo(endlessId);
    expect([endless?.until ?? null, endless?.reason]).toEqual([null, "threats"]);
    await expect(fetch.signinWithPassword(accountId, password)).rejects.toThrow(/userRestrictedIndefinitely/);
    await adminAgent.fetch.releaseUser(endlessId);
    expect((await fetch.signinWithPassword(accountId, password)).jwt).toBeTruthy();
  });

  it("releases the restrictions after one that cannot be saved", async () => {
    const userService = getLiveService<srv.UserService>("user");
    const brokenId = await signupWithPassword(userSpec.testEmail(), sample.string({ length: 12 }));
    const nextId = await signupWithPassword(userSpec.testEmail(), sample.string({ length: 12 }));
    for (const userId of [brokenId, nextId])
      await adminAgent.fetch.restrictUser(userId, "spam", dayjs().subtract(1, "minute"));
    const unlisten = userService.listenPre("save", (user) => {
      if (user.id === brokenId) throw new Error("this row does not save");
    });
    try {
      await runInternal("user", "releaseExpiredRestrictions");
    } finally {
      unlisten();
    }
    expect((await fetch.user(brokenId)).status).toBe("restricted");
    expect((await fetch.user(nextId)).status).toBe("active");
    await runInternal("user", "releaseExpiredRestrictions");
    expect((await fetch.user(brokenId)).status).toBe("active");
  });

  it("refuses a blank nickname in the general update, and saves the profile of a member who never had one", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const update = async (nickname: string) =>
      await agent.fetch.updateUser(agent.user.id, { nickname, image: null, images: [] });
    expect((await update("")).nickname).toBe("");
    expect((await update("kang")).nickname).toBe("kang");
    await expect(update("   ")).rejects.toThrow(/invalidNicknameLength/);
    expect((await agent.fetch.getSelf())?.nickname).toBe("kang");
  });

  it("asks a console session that names no member to sign in as one before it changes 'its' member password", async () => {
    await expect(adminAgent.fetch.changePassword(sample.string({ length: 12 }), "password")).rejects.toThrow(
      /noAuthenticationWithRoles/,
    );
  });

  it("tells when a member was last here, which the active-user counts read", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const { userModel } = getLiveService<srv.UserService>("user");
    const longAgo = dayjs().subtract(40, "day");
    await userModel.User.updateOne({ id: agent.user.id }, { lastLoginAt: longAgo });
    const { updatedAt } = await userModel.getUser(agent.user.id);
    const isHere = async () => await userModel.existsByLoginAt(dayjs().subtract(1, "hour"), undefined, ["active"]);
    await userModel.User.updateMany({ id: { ne: agent.user.id } }, { lastLoginAt: longAgo });
    expect(await isHere()).toBeFalsy();

    //? The sign-up itself was a visit, and one is noted ten minutes after another at the earliest.
    setSystemTime(dayjs().add(11, "minute").toDate());
    try {
      await agent.fetch.myAccountId();
      await until(isHere);
    } finally {
      setSystemTime();
    }
    const seen = await userModel.getUser(agent.user.id);
    expect(seen.updatedAt.valueOf()).toBe(updatedAt.valueOf());
  });

  it("stops an access token at once when its session signs out", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    expect((await agent.fetch.getSelf())?.id).toBe(agent.user.id);
    await agent.fetch.signoutUser(null);
    expect(await agent.fetch.getSelf()).toBeNull();
  });

  it("moves an account onto a new number only with the code sent to it", async () => {
    const passwordAgent = await userSpec.getUserAgentWithPassword();
    await expect(passwordAgent.fetch.setPhoneInActiveUser("010-9999-1111", "000000")).rejects.toThrow();
  });

  it("sends a sign-in code only to a number already on an account, and spends the sign token once", async () => {
    const [, phone = ""] = userSpec.testPhones;
    const phoneCode = userSpec.testPhoneCode;
    await userSpec.getUserAgentWithPhone(1);
    const otherPhone = "010-9999-0000";
    await expect(fetch.requestPhoneCodeForSignin(otherPhone, "signin")).rejects.toThrow();
    await expect(fetch.getSignTokenForSignin(otherPhone, phoneCode)).rejects.toThrow();
    await fetch.requestPhoneCodeForSignin(phone, "signin");
    const signToken = await fetch.getSignTokenForSignin(phone, phoneCode);
    const accessToken = await fetch.signinWithSignToken(signToken);
    expect(accessToken.jwt).toBeTruthy();
    await expect(fetch.signinWithSignToken(signToken)).rejects.toThrow();
  });

  it("verifies an email only with the code sent to that address", async () => {
    const emailCode = userSpec.testEmailCode;
    const email = userSpec.testEmail();
    const { userId, signupToken } = await fetch.generatePrepareUser(null);
    await fetch.setAccountIdInPrepareUser(userId, email, signupToken);
    await fetch.requestEmailCodeInPrepareUser(userId, signupToken);
    await expect(fetch.verifyEmailInPrepareUser(userId, "000000", signupToken)).rejects.toThrow();
    await fetch.verifyEmailInPrepareUser(userId, emailCode, signupToken);
    expect((await fetch.user(userId)).verifies).toContain("email");

    await fetch.setAccountIdInPrepareUser(userId, `other-${email}`, signupToken);
    expect((await fetch.user(userId)).verifies).not.toContain("email");
  });
});

describe("Leaving", () => {
  const survey = { type: "unsatisfied", reason: "too slow", satisfaction: 1, voc: "", at: dayjs() } as const;
  let userService: srv.UserService;
  const storedOf = async (userId: string) =>
    await userService.userModel.User.findById(userId, { leaveInfo: true }, { withRemoved: true });

  beforeAll(async () => {
    userService = await liveUserService(await userSpec.getUserAgentWithPassword());
  });

  it("removes the account, then keeps its survey and its leave record on the removed row", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const [leaveKey] = await userService.userModel.getLeaveKeys(agent.user.id);
    const removed = await agent.fetch.leaveSelf(survey);
    expect(removed.removedAt).toBeTruthy();
    await expect(userService.getUser(agent.user.id)).rejects.toThrow();
    const stored = await storedOf(agent.user.id);
    expect([stored?.leaveInfo?.type, stored?.leaveInfo?.reason, stored?.leaveInfo?.satisfaction]).toEqual([
      "unsatisfied",
      "too slow",
      1,
    ]);
    expect(stored?.leaveInfo?.at.isSame(survey.at, "second")).toBe(true);
    await expect(userService.userModel.assertResignable(leaveKey ?? "", 30)).rejects.toThrow(/resignupNotAvailable/);
    expect(leaveKey).toBeTruthy();
    expect(await userService.userModel.userCache.get("leftAt", hashToken(leaveKey ?? ""))).toBeFalsy();
  });

  it("removes an account that answered no survey and writes none", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    await agent.fetch.leaveSelf(null);
    await expect(userService.getUser(agent.user.id)).rejects.toThrow();
    expect((await storedOf(agent.user.id))?.leaveInfo ?? null).toBeNull();
  });

  it("answers the removal even when the survey cannot be written after it", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const model = userService.userModel;
    Object.defineProperty(model, "writeLeaveInfo", {
      value: async () => {
        throw new Error("survey store unavailable");
      },
      configurable: true,
    });
    try {
      const removed = await agent.fetch.leaveSelf(survey);
      expect(removed.removedAt).toBeTruthy();
    } finally {
      Reflect.deleteProperty(model, "writeLeaveInfo");
    }
    await expect(userService.getUser(agent.user.id)).rejects.toThrow();
    expect((await storedOf(agent.user.id))?.leaveInfo ?? null).toBeNull();
  });

  it("drops the leaving device, removes the account and ends its sessions in one call", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const device = {
      token: "dummy-leaving-token",
      provider: "fcm",
      platform: "web",
      deviceId: "leaving-device",
      updatedAt: dayjs(),
    } as const;
    expect(await agent.fetch.addNotiDeviceTokenOfSelf(device)).toBeTruthy();
    expect((await agent.fetch.leaveAndSignoutSelf(survey, device.deviceId)).jwt).toBeFalsy();
    await expect(userService.getUser(agent.user.id)).rejects.toThrow();
    const stored = await userService.userModel.User.findById(
      agent.user.id,
      { notiInfo: true, leaveInfo: true },
      { withRemoved: true },
    );
    expect((stored?.notiInfo?.deviceTokens ?? []).map((each) => each.deviceId)).not.toContain(device.deviceId);
    expect(stored?.leaveInfo?.type).toBe("unsatisfied");
    expect(await agent.fetch.getSelf()).toBeNull();
  });

  describe("with `leave.purgeAfterDays`", () => {
    let fileService: srv.FileService;
    const asked = {
      ...{ nickname: true, image: true, images: true, accountId: true, password: true, name: true, phone: true },
      ...{ verifiedEmails: true, notiInfo: true, appleRefreshToken: true, leaveInfo: true, emptiedAt: true },
      foldedAccountId: true,
    };
    const rowOf = async (userId: string) =>
      (await userService.userModel.User.findById(userId, asked, { withRemoved: true })) as unknown;
    const fieldsOf = async (userId: string) => ({ ...((await rowOf(userId)) as Record<string, unknown> | null) });
    const setPurgeAfterDays = (purgeAfterDays: number | null) => {
      userService.leavePolicy.purgeAfterDays = purgeAfterDays;
    };
    const sizeOf = async ({ url }: cnst.LightFile) =>
      await fileService.storageApi.getDataSize(url.slice(url.indexOf("/test/") + 1));
    const storedOf = async (fileId: string) =>
      await fileService.fileModel.File.findById(fileId, null, { withRemoved: true });
    const memberWithPictures = async (others: cnst.LightFile[] = []) => {
      const agent = await userSpec.getUserAgentWithPassword();
      const [image, ...images] = await fileSpec.getActiveFiles(2, agent.fetch);
      await userService.userModel.User.updateById(agent.user.id, {
        image: image?.id,
        images: [...images, ...others].map(({ id }) => id),
        name: "Ann Lee",
        phone: "010-9999-0000",
        verifiedEmails: ["ann@example.com"],
      });
      return { agent, userId: agent.user.id, pictures: [image, ...images].filter((each) => !!each) };
    };

    beforeAll(() => {
      fileService = getLiveService<srv.FileService>("file");
    });
    afterEach(() => {
      setPurgeAfterDays(null);
      setSystemTime();
    });

    it("keeps the row and the pictures of a member who left, unless an app asks", async () => {
      const { agent, userId, pictures } = await memberWithPictures();
      await agent.fetch.leaveSelf(null);
      setSystemTime(dayjs().add(3, "day").toDate());
      await runInternal("user", "purgeDepartures");
      expect(await rowOf(userId)).toMatchObject({ name: "Ann Lee", phone: "010-9999-0000" });
      for (const picture of pictures) expect(await sizeOf(picture)).toBeGreaterThan(0);
    });

    it("empties what tells who the member was, deletes their own pictures, and the row once its days are over", async () => {
      const adminAgent = await adminAgentOnce();
      const [shared] = await fileSpec.getActiveFiles(1, adminAgent.fetch);
      if (!shared) throw new Error("the administrator's file was not stored");
      const left = await memberWithPictures([shared]);
      const stayed = await memberWithPictures();
      const [leaveKey] = await userService.userModel.getLeaveKeys(left.userId);
      await left.agent.fetch.leaveSelf(survey);
      setPurgeAfterDays(2);
      const leftAt = dayjs();

      await runInternal("user", "purgeDepartures");
      const row = await fieldsOf(left.userId);
      expect(row).toMatchObject({ nickname: "", images: [], verifiedEmails: [], leaveInfo: { reason: "too slow" } });
      for (const field of ["accountId", "foldedAccountId", "password", "name", "phone", "image"])
        expect(row[field] ?? null).toBeNull();
      expect(row.emptiedAt).toBeTruthy();
      for (const picture of left.pictures) {
        expect(await sizeOf(picture)).toBeNull();
        expect((await storedOf(picture.id)) ?? null).toBeNull();
      }
      expect(await sizeOf(shared)).toBeGreaterThan(0);

      setSystemTime(leftAt.add(47, "hour").toDate());
      await runInternal("user", "purgeDepartures");
      expect(await rowOf(left.userId)).toBeTruthy();
      setSystemTime(leftAt.add(49, "hour").toDate());
      await runInternal("user", "purgeDepartures");
      expect(await rowOf(left.userId)).toBeNull();
      await expect(userService.userModel.assertResignable(leaveKey ?? "", 60)).rejects.toThrow(/resignupNotAvailable/);

      expect(await rowOf(stayed.userId)).toMatchObject({ name: "Ann Lee", phone: "010-9999-0000" });
      for (const picture of stayed.pictures) expect(await sizeOf(picture)).toBeGreaterThan(0);
    });

    it("keeps a picture another record shows, and says in which field, but not for a record itself removed", async () => {
      const { bannerModel } = getLiveService<srv.BannerService>("banner");
      const left = await memberWithPictures();
      const [shown, unseen] = left.pictures;
      const bannerWith = async (image?: string) =>
        await bannerModel.createBanner({ image, href: "/", target: "_self", from: dayjs() });
      const banner = await bannerWith(shown?.id);
      await bannerModel.removeBanner((await bannerWith(unseen?.id)).id);
      await left.agent.fetch.leaveSelf(null);
      setPurgeAfterDays(1);
      const warn = spyOn(userService.logger, "warn");
      try {
        await runInternal("user", "purgeDepartures");
        expect(warn.mock.calls.flat().join()).toContain(`${shown?.id} (shown in banner.image)`);
      } finally {
        warn.mockRestore();
      }
      expect(await fieldsOf(left.userId)).toMatchObject({ nickname: "", images: [] });
      expect((await fieldsOf(left.userId)).emptiedAt).toBeTruthy();
      expect((await bannerModel.getBanner(banner.id)).image).toBe(shown?.id ?? "");
      if (shown && unseen) expect([await sizeOf(shown), await sizeOf(unseen)]).toEqual([expect.any(Number), null]);
      expect(await storedOf(shown?.id ?? "")).toMatchObject({ status: "active" });
    });

    it("empties the row though the other records cannot be asked, and keeps its pictures for a later run", async () => {
      const { agent, userId, pictures } = await memberWithPictures();
      await agent.fetch.leaveSelf(null);
      setPurgeAfterDays(1);
      const asking = spyOn(fileService, "fieldsNaming").mockRejectedValue(new Error("the statement timed out"));
      try {
        await runInternal("user", "purgeDepartures");
        const row = await fieldsOf(userId);
        for (const field of ["accountId", "phone", "emptiedAt"]) expect(row[field] ?? null).toBeNull();
        for (const picture of pictures) expect(await sizeOf(picture)).toBeGreaterThan(0);
      } finally {
        asking.mockRestore();
      }
      await runInternal("user", "purgeDepartures");
      for (const picture of pictures) expect(await sizeOf(picture)).toBeNull();
    });

    it("deletes no row while the storage keeps its picture, and goes on with it in a later run", async () => {
      const stuck = await memberWithPictures();
      const next = await memberWithPictures();
      for (const { agent } of [stuck, next]) await agent.fetch.leaveSelf(null);
      setPurgeAfterDays(0);
      const refused = stuck.pictures.at(-1)?.url;
      const { storageApi } = fileService;
      const deleteData = storageApi.deleteData.bind(storageApi);
      const refusing = spyOn(storageApi, "deleteData").mockImplementation(
        async (url) => url !== refused && (await deleteData(url)),
      );
      try {
        await runInternal("user", "purgeDepartures");
        await runInternal("user", "purgeDepartures");
        const row = await fieldsOf(stuck.userId);
        expect(row).toMatchObject({ nickname: "", images: [stuck.pictures[1]?.id] });
        for (const field of ["accountId", "phone", "emptiedAt"]) expect(row[field] ?? null).toBeNull();
        expect(await rowOf(next.userId)).toBeNull();
      } finally {
        refusing.mockRestore();
      }
      await runInternal("user", "purgeDepartures");
      expect(await rowOf(stuck.userId)).toBeNull();
      for (const picture of [...stuck.pictures, ...next.pictures]) expect(await sizeOf(picture)).toBeNull();
    });

    it("takes the rows it tried last at the end, so those it cannot finish do not fill every run", async () => {
      setPurgeAfterDays(1);
      await runInternal("user", "purgeDepartures");
      const [stuck, next] = [await memberWithPictures(), await memberWithPictures()];
      for (const { agent } of [stuck, next]) await agent.fetch.leaveSelf(null);
      const oneAtATime = new DepartedMembers(userService.userModel.User, { maxPerRun: 1 });
      const erasePictures = async (_: string[], userId: string) => {
        if (userId === stuck.userId) throw new Error("the storage refuses");
        return [];
      };
      const runs = [];
      for (let run = 0; run < 3; run++)
        runs.push(
          await oneAtATime.empty({
            erasePictures,
            fieldsNaming: async () => new Map(),
            revokeApple: async () => {},
            purgePasskeys: async () => {},
          }),
        );
      expect(runs.map(({ emptiedNum, failures }) => [emptiedNum, failures.map(({ userId }) => userId)])).toEqual([
        [0, [stuck.userId]],
        [1, []],
        [0, [stuck.userId]],
      ]);
    });

    it("asks Apple again for a sign-in it did not revoke, and lets no refusal hold the row back", async () => {
      const { agent, userId } = await memberWithPictures();
      await userService.userModel.setAppleRefreshToken(userId, "apple-refresh-token");
      const revoke = spyOn(SsoProvider, "revokeApple").mockResolvedValue(false);
      try {
        await agent.fetch.leaveSelf(null);
        setPurgeAfterDays(1);
        await until(() => revoke.mock.calls.length === 1);
        await runInternal("user", "purgeDepartures");
        expect(revoke).toHaveBeenCalledTimes(2);
        expect(await rowOf(userId)).toMatchObject({ appleRefreshToken: "apple-refresh-token", images: [] });
        setSystemTime(dayjs().add(2, "day").toDate());
        await runInternal("user", "purgeDepartures");
        expect(await rowOf(userId)).toBeNull();
      } finally {
        revoke.mockRestore();
      }
    });
  });
});

describe("Email Verification of an Active Account", () => {
  const code = userSpec.testEmailCode ?? "";
  const wrongCode = code === "000000" ? "111111" : "000000";
  let anonFetch: typeof sharedFetch;
  let userService: srv.UserService;
  const verifiedOf = async (agent: userSpec.UserAgent) => await userService.listVerifiedEmails(agent.user.id);

  beforeAll(async () => {
    anonFetch = await getOrSetupSignalTestFetch<typeof sharedFetch>();
    userService = await liveUserService(await userSpec.getUserAgentWithPassword());
  });

  it("proves a second address with the code mailed to it and leaves the sign-in ID where it was", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const accountId = (await agent.fetch.myAccountId()) ?? "";
    const address = userSpec.testEmail();
    expect(await agent.fetch.requestEmailCodeInActiveUser(` ${address.toUpperCase()} `)).toBe(true);
    expect(await agent.fetch.verifyEmailInActiveUser(address, code)).toBe(true);
    expect((await verifiedOf(agent)).sort()).toEqual([accountId, address].sort());
    expect(await agent.fetch.myAccountId()).toBe(accountId);
    expect((await agent.fetch.getSelf())?.verifies).toEqual(agent.user.verifies);
    await agent.fetch.requestEmailCodeInActiveUser(address);
    expect(await agent.fetch.verifyEmailInActiveUser(address, code)).toBe(true);
    expect((await verifiedOf(agent)).sort()).toEqual([accountId, address].sort());
  });

  it("keeps a verify code and a password-reset code apart, each refused by the other flow", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const accountId = (await agent.fetch.myAccountId()) ?? "";
    await agent.fetch.requestEmailCodeInActiveUser(accountId);
    await expect(anonFetch.verifyEmailCodeForResetPassword(accountId, code)).rejects.toThrow(/invalidEmailCode/);
    expect(await agent.fetch.verifyEmailInActiveUser(accountId, code)).toBe(true);
    await anonFetch.requestEmailCodeForResetPassword(accountId);
    await expect(agent.fetch.verifyEmailInActiveUser(accountId, code)).rejects.toThrow(/invalidEmailCode/);
    expect(typeof (await anonFetch.verifyEmailCodeForResetPassword(accountId, code))).toBe("string");
  });

  it("counts no guess while no code is live, so guessing alone never locks a user's reset", async () => {
    const stranger = anonFetch.clone() as typeof sharedFetch;
    const target = await userSpec.getUserAgentWithPassword();
    const accountId = (await target.fetch.myAccountId()) ?? "";
    for (let missNum = 0; missNum < 12; missNum++)
      await expect(stranger.verifyEmailCodeForResetPassword(accountId, wrongCode)).rejects.toThrow(/invalidEmailCode/);
    await stranger.requestEmailCodeForResetPassword(accountId);
    expect(typeof (await stranger.verifyEmailCodeForResetPassword(accountId, code))).toBe("string");
  });

  it("drops a code after five guesses, and a fresh code takes its own five", async () => {
    const stranger = anonFetch.clone() as typeof sharedFetch;
    const target = await userSpec.getUserAgentWithPassword();
    const accountId = (await target.fetch.myAccountId()) ?? "";
    await stranger.requestEmailCodeForResetPassword(accountId);
    for (let missNum = 0; missNum < 5; missNum++)
      await expect(stranger.verifyEmailCodeForResetPassword(accountId, wrongCode)).rejects.toThrow(/invalidEmailCode/);
    await expect(stranger.verifyEmailCodeForResetPassword(accountId, code)).rejects.toThrow(/invalidEmailCode/);
    await stranger.requestEmailCodeForResetPassword(accountId);
    expect(typeof (await stranger.verifyEmailCodeForResetPassword(accountId, code))).toBe("string");
  });

  it("spends each flow's guesses on its own code, so the public reset check never drops a verify code, nor the reverse", async () => {
    const stranger = anonFetch.clone() as typeof sharedFetch;
    const resetTarget = await userSpec.getUserAgentWithPassword();
    const resetAccountId = (await resetTarget.fetch.myAccountId()) ?? "";
    const address = userSpec.testEmail();
    await resetTarget.fetch.requestEmailCodeInActiveUser(address);
    await stranger.requestEmailCodeForResetPassword(resetAccountId);
    for (let missNum = 0; missNum < 5; missNum++)
      await expect(stranger.verifyEmailCodeForResetPassword(resetAccountId, wrongCode)).rejects.toThrow(
        /invalidEmailCode/,
      );
    expect(await resetTarget.fetch.verifyEmailInActiveUser(address, code)).toBe(true);

    const verifier = await userSpec.getUserAgentWithPassword();
    const verifierAccountId = (await verifier.fetch.myAccountId()) ?? "";
    const verifierAddress = userSpec.testEmail();
    await verifier.fetch.requestEmailCodeInActiveUser(verifierAddress);
    await stranger.requestEmailCodeForResetPassword(verifierAccountId);
    for (let missNum = 0; missNum < 5; missNum++)
      await expect(verifier.fetch.verifyEmailInActiveUser(verifierAddress, wrongCode)).rejects.toThrow(
        /invalidEmailCode/,
      );
    expect(typeof (await stranger.verifyEmailCodeForResetPassword(verifierAccountId, code))).toBe("string");
  });

  it("asks a reset of an address without an account to stop where one with an account does", async () => {
    const known = (await (await userSpec.getUserAgentWithPassword()).fetch.myAccountId()) ?? "";
    for (const accountId of [known, userSpec.testEmail()]) {
      const caller = anonFetch.clone() as typeof sharedFetch;
      for (let sendNum = 0; sendNum < 5; sendNum++)
        expect(await caller.requestEmailCodeForResetPassword(accountId)).toBe(true);
      await expect(caller.requestEmailCodeForResetPassword(accountId)).rejects.toThrow(/tooManyEmailCodes/);
      await expect(caller.resetPasswordWithSignToken(accountId, "next-password-1", "no-such-token")).rejects.toThrow(
        /invalidSignToken/,
      );
    }
  });

  it("keeps a pending verify code when anyone asks to reset the account's password", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const accountId = (await agent.fetch.myAccountId()) ?? "";
    const address = userSpec.testEmail();
    await agent.fetch.requestEmailCodeInActiveUser(address);
    await anonFetch.requestEmailCodeForResetPassword(accountId);
    expect(await agent.fetch.verifyEmailInActiveUser(address, code)).toBe(true);
    expect(await verifiedOf(agent)).toContain(address);
  });

  //? Pins getAccountId to a stale answer, standing in for an admin moving the accountId between the read and the write.
  const withAccountIdRead = async (accountId: string | null, run: () => Promise<unknown>) => {
    const model = userService.userModel;
    Object.defineProperty(model, "getAccountId", { value: async () => accountId, configurable: true });
    try {
      await run();
    } finally {
      Reflect.deleteProperty(model, "getAccountId");
    }
  };

  it("lists the address beside the account ID when the account ID moved off it mid-verify", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const accountId = (await agent.fetch.myAccountId()) ?? "";
    const address = userSpec.testEmail();
    await agent.fetch.requestEmailCodeInActiveUser(address);
    await withAccountIdRead(address, () => agent.fetch.verifyEmailInActiveUser(address, code));
    expect((await verifiedOf(agent)).sort()).toEqual([accountId, address].sort());
  });

  it("refuses to report an address verified when nothing was stored", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    await agent.fetch.leaveSelf(null);
    await withAccountIdRead(null, async () => {
      await expect(userService.userModel.addVerifiedEmail(agent.user.id, userSpec.testEmail())).rejects.toThrow(
        /emailVerifyNotSaved/,
      );
    });
  });

  it("proves the account ID itself the way sign-up does once an admin moved it", async () => {
    const adminAgent = await adminAgentOnce();
    const agent = await userSpec.getUserAgentWithPassword();
    const moved = userSpec.testEmail();
    await adminAgent.fetch.setAccountIdByAdmin(agent.user.id, moved);
    expect(await verifiedOf(agent)).toEqual([]);
    await agent.fetch.requestEmailCodeInActiveUser(moved);
    await agent.fetch.verifyEmailInActiveUser(moved, code);
    expect((await adminAgent.fetch.user(agent.user.id)).verifies).toContain("email");
    expect(await verifiedOf(agent)).toEqual([moved]);
    expect(await userService.userModel.getVerifiedEmails(agent.user.id)).toEqual([]);
  });

  it("refuses a wrong code, then a used one", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const address = userSpec.testEmail();
    await agent.fetch.requestEmailCodeInActiveUser(address);
    await expect(agent.fetch.verifyEmailInActiveUser(address, wrongCode)).rejects.toThrow(/invalidEmailCode/);
    await agent.fetch.verifyEmailInActiveUser(address, code);
    await expect(agent.fetch.verifyEmailInActiveUser(address, code)).rejects.toThrow(/invalidEmailCode/);
  });

  it("refuses a code for another address, or one another account asked for", async () => {
    const asker = await userSpec.getUserAgentWithPassword();
    const other = await userSpec.getUserAgentWithPassword();
    const [asked, unasked] = [userSpec.testEmail(), userSpec.testEmail()];
    await asker.fetch.requestEmailCodeInActiveUser(asked);
    await expect(asker.fetch.verifyEmailInActiveUser(unasked, code)).rejects.toThrow(/invalidEmailCode/);
    await expect(other.fetch.verifyEmailInActiveUser(asked, code)).rejects.toThrow(/invalidEmailCode/);
    expect(await verifiedOf(other)).not.toContain(asked);
    expect(await verifiedOf(asker)).not.toContain(unasked);
  });

  it("refuses a code past its ten minutes", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const address = userSpec.testEmail();
    //? Redis ends the code by its own clock, so the code is asked for in the past: a clock moved forward ends none there.
    setSystemTime(dayjs().subtract(11, "minute").toDate());
    try {
      await agent.fetch.requestEmailCodeInActiveUser(address);
    } finally {
      setSystemTime();
    }
    await expect(agent.fetch.verifyEmailInActiveUser(address, code)).rejects.toThrow(/invalidEmailCode/);
    expect(await verifiedOf(agent)).not.toContain(address);
  });

  it("caps the codes per address", async () => {
    const [first, second] = [await userSpec.getUserAgentWithPassword(), await userSpec.getUserAgentWithPassword()];
    const shared = userSpec.testEmail();
    for (let sendNum = 0; sendNum < 3; sendNum++) await first.fetch.requestEmailCodeInActiveUser(shared);
    for (let sendNum = 0; sendNum < 2; sendNum++) await second.fetch.requestEmailCodeInActiveUser(shared);
    await expect(second.fetch.requestEmailCodeInActiveUser(shared)).rejects.toThrow(/tooManyEmailCodes/);
  });

  it("answers an address another account signs in with like any other, and proves it for the caller alone", async () => {
    const holder = await userSpec.getUserAgentWithPassword();
    const prover = await userSpec.getUserAgentWithPassword();
    const holderAddress = (await holder.fetch.myAccountId()) ?? "";
    const fresh = userSpec.testEmail();
    expect(await prover.fetch.requestEmailCodeInActiveUser(holderAddress)).toBe(true);
    expect(await prover.fetch.verifyEmailInActiveUser(holderAddress, code)).toBe(true);
    expect(await prover.fetch.requestEmailCodeInActiveUser(fresh)).toBe(true);
    expect(await verifiedOf(prover)).toContain(holderAddress);
    expect(await verifiedOf(holder)).toEqual([holderAddress]);
    expect(await holder.fetch.myAccountId()).toBe(holderAddress);
  });

  it("refuses a signed-out caller and an address that is not one", async () => {
    await expect(anonFetch.requestEmailCodeInActiveUser(userSpec.testEmail())).rejects.toThrow();
    await expect(anonFetch.verifyEmailInActiveUser(userSpec.testEmail(), code)).rejects.toThrow();
    const agent = await userSpec.getUserAgentWithPassword();
    await expect(agent.fetch.requestEmailCodeInActiveUser("not an address")).rejects.toThrow(/invalidAccountId/);
  });
});

describe("Removing a Verified Email", () => {
  const code = userSpec.testEmailCode ?? "";
  let anonFetch: typeof sharedFetch;
  let userService: srv.UserService;
  const proveEmail = async (agent: userSpec.UserAgent, address: string) => {
    await agent.fetch.requestEmailCodeInActiveUser(address);
    await agent.fetch.verifyEmailInActiveUser(address, code);
  };
  const listedOf = async (agent: userSpec.UserAgent) =>
    (await agent.fetch.verifiedEmailsOfSelf())
      .map(({ email, isAccountId }) => ({ email, isAccountId }))
      .sort((a, b) => a.email.localeCompare(b.email));

  beforeAll(async () => {
    anonFetch = await getOrSetupSignalTestFetch<typeof sharedFetch>();
    userService = await liveUserService(await userSpec.getUserAgentWithPassword());
  });

  it("lists the sign-in address as such beside each address proven after sign-up", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const accountId = (await agent.fetch.myAccountId()) ?? "";
    const extra = userSpec.testEmail();
    expect(await listedOf(agent)).toEqual([{ email: accountId, isAccountId: true }]);
    await proveEmail(agent, extra);
    expect(await listedOf(agent)).toEqual(
      [
        { email: accountId, isAccountId: true },
        { email: extra, isAccountId: false },
      ].sort((a, b) => a.email.localeCompare(b.email)),
    );
  });

  it("removes an extra address however it is spelled, and leaves the sign-in ID and its verifies alone", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const accountId = (await agent.fetch.myAccountId()) ?? "";
    const [kept, removed] = [userSpec.testEmail(), userSpec.testEmail()];
    await proveEmail(agent, kept);
    await proveEmail(agent, removed);
    const verifies = (await agent.fetch.getSelf())?.verifies;
    expect(await agent.fetch.removeVerifiedEmailOfSelf(` ${removed.toUpperCase()} `)).toBe(true);
    expect((await userService.listVerifiedEmails(agent.user.id)).sort()).toEqual([accountId, kept].sort());
    expect(await agent.fetch.myAccountId()).toBe(accountId);
    expect((await agent.fetch.getSelf())?.verifies).toEqual(verifies);
  });

  it("refuses an address that is not listed, including one already removed", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const address = userSpec.testEmail();
    await expect(agent.fetch.removeVerifiedEmailOfSelf(address)).rejects.toThrow(/verifiedEmailNotFound/);
    await proveEmail(agent, address);
    await agent.fetch.removeVerifiedEmailOfSelf(address);
    await expect(agent.fetch.removeVerifiedEmailOfSelf(address)).rejects.toThrow(/verifiedEmailNotFound/);
  });

  it("refuses the sign-in address however it is spelled, and keeps it listed", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const accountId = (await agent.fetch.myAccountId()) ?? "";
    await expect(agent.fetch.removeVerifiedEmailOfSelf(accountId.toUpperCase())).rejects.toThrow(
      /signinEmailNotRemovable/,
    );
    expect(await userService.listVerifiedEmails(agent.user.id)).toEqual([accountId]);
  });

  it("treats an address an admin moved the account ID onto as the sign-in address, proven or not", async () => {
    const adminAgent = await adminAgentOnce();
    const agent = await userSpec.getUserAgentWithPassword();
    const address = userSpec.testEmail();
    await proveEmail(agent, address);
    await adminAgent.fetch.setAccountIdByAdmin(agent.user.id, address);
    expect((await adminAgent.fetch.user(agent.user.id)).verifies).not.toContain("email");
    expect(await listedOf(agent)).toEqual([{ email: address, isAccountId: true }]);
    await expect(agent.fetch.removeVerifiedEmailOfSelf(address)).rejects.toThrow(/signinEmailNotRemovable/);
    expect(await userService.listVerifiedEmails(agent.user.id)).toEqual([address]);
  });

  it("shows the sign-in address once when its lowercase copy is also verified, and keeps the invite list as it was", async () => {
    const adminAgent = await adminAgentOnce();
    const agent = await userSpec.getUserAgentWithPassword();
    const address = userSpec.testEmail();
    const spelled = address.replace(/[a-z]/, (letter) => letter.toUpperCase());
    await proveEmail(agent, address);
    await userService.userModel.User.updateById(agent.user.id, { accountId: spelled });
    await proveEmail(agent, spelled);
    expect((await adminAgent.fetch.user(agent.user.id)).verifies).toContain("email");
    expect(await userService.listVerifiedEmails(agent.user.id)).toEqual([spelled, address]);
    expect(await listedOf(agent)).toEqual([{ email: spelled, isAccountId: true }]);
    await expect(agent.fetch.removeVerifiedEmailOfSelf(address)).rejects.toThrow(/signinEmailNotRemovable/);
  });

  it("removes only the caller's own address, and refuses a signed-out caller", async () => {
    const owner = await userSpec.getUserAgentWithPassword();
    const other = await userSpec.getUserAgentWithPassword();
    const address = userSpec.testEmail();
    await proveEmail(owner, address);
    await expect(other.fetch.removeVerifiedEmailOfSelf(address)).rejects.toThrow(/verifiedEmailNotFound/);
    await expect(anonFetch.removeVerifiedEmailOfSelf(address)).rejects.toThrow();
    await expect(anonFetch.verifiedEmailsOfSelf()).rejects.toThrow();
    expect(await userService.listVerifiedEmails(owner.user.id)).toContain(address);
    expect((await listedOf(other)).map(({ email }) => email)).not.toContain(address);
  });
});

describe("Two at the same moment", () => {
  let fetch: typeof sharedFetch;
  let adminAgent: adminSpec.AdminAgent;
  let userService: srv.UserService;
  let userModel: srv.UserService["userModel"];
  beforeAll(async () => {
    fetch = await getOrSetupSignalTestFetch<typeof sharedFetch>();
    adminAgent = await adminAgentOnce();
    userService = await liveUserService(await userSpec.getUserAgentWithPassword());
    ({ userModel } = userService);
  });

  it("activates one of two drafts that hold the same id or the same number, sent at the same moment", async () => {
    const taken = { accountId: userSpec.testEmail(), phone: "010-7777-0001" };
    const draftsWith = async (keys: Partial<typeof taken>) =>
      await Promise.all(
        ["a", "b", "c"].map(async () => {
          const person = fetch.clone() as typeof sharedFetch;
          const { userId, signupToken } = await person.generatePrepareUser(null);
          await userModel.User.updateById(userId, { accountId: userSpec.testEmail(), verifies: ["email"], ...keys });
          return { userId, activate: async () => await person.activateUser(userId, signupToken) };
        }),
      );
    for (const [keys, refusal] of [
      [{ accountId: taken.accountId }, "accountIdAlreadyExists"],
      [{ phone: taken.phone }, "phoneAlreadyExists"],
    ] as const) {
      const drafts = await draftsWith(keys);
      const answers = await Promise.allSettled(drafts.map(async ({ activate }) => await activate()));
      expect(answers.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
      for (const answer of answers) if (answer.status === "rejected") expect(String(answer.reason)).toContain(refusal);
      const [late] = await draftsWith(keys);
      await expect(adminAgent.fetch.activateUserByAdmin(late?.userId ?? "")).rejects.toThrow(refusal);
    }
  });

  it("activates one of two drafts that hold one mailbox in two spellings, as a server of the version before stores it", async () => {
    const accountId = userSpec.testEmail();
    const drafts = await Promise.all(
      [accountId, accountId.toUpperCase()].map(async (spelled) => {
        const person = fetch.clone() as typeof sharedFetch;
        const { userId, signupToken } = await person.generatePrepareUser(null);
        await userModel.User.updateById(userId, { accountId: spelled, verifies: ["email"] });
        return async () => await person.activateUser(userId, signupToken);
      }),
    );
    const answers = await Promise.allSettled(drafts.map(async (activate) => await activate()));
    expect(answers.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("lets an administrator respell an account's own id, and moves no account onto another's mailbox", async () => {
    const [first, second] = [await userSpec.getUserAgentWithPassword(), await userSpec.getUserAgentWithPassword()];
    const accountId = userSpec.testEmail();
    await userModel.User.updateOne({ id: first.user.id }, { accountId: accountId.toUpperCase() });
    await expect(adminAgent.fetch.setAccountIdByAdmin(second.user.id, accountId)).rejects.toThrow(
      /accountIdAlreadyExists/,
    );
    await adminAgent.fetch.setAccountIdByAdmin(first.user.id, accountId);
    expect(await userModel.getAccountId(first.user.id)).toBe(accountId);
    await expect(adminAgent.fetch.setAccountIdByAdmin(first.user.id, accountId)).rejects.toThrow(
      /accountIdAlreadyExists/,
    );
  });

  it("keeps what a member proved when an administrator only respells the id, and not when the address changes", async () => {
    const { user } = await userSpec.getUserAgentWithPassword();
    const [accountId, otherId] = [userSpec.testEmail(), userSpec.testEmail()];
    const verifiesOf = async () => (await userModel.User.pickById(user.id, { verifies: true })).verifies;
    await userModel.User.updateOne(
      { id: user.id },
      { accountId: accountId.toUpperCase(), verifies: ["google", "email", "phone"] },
    );
    await adminAgent.fetch.setAccountIdByAdmin(user.id, accountId);
    expect(await verifiesOf()).toEqual(["google", "email", "phone"]);
    await adminAgent.fetch.setAccountIdByAdmin(user.id, otherId);
    expect(await verifiesOf()).toEqual(["phone"]);
  });

  it("finds an account for the console by its address in any capitals", async () => {
    const agents = [await userSpec.getUserAgentWithPassword(), await userSpec.getUserAgentWithPassword()];
    const accountId = userSpec.testEmail();
    const typed = `${accountId.charAt(0).toUpperCase()}${accountId.slice(1)}`;
    const [newId = "", oldId = ""] = agents.map(({ user }) => user.id);
    await userModel.User.updateOne({ id: newId }, { accountId });
    await userModel.User.updateOne({ id: oldId }, { accountId: accountId.toUpperCase() });
    for (const asked of [accountId, typed, accountId.toUpperCase()])
      expect((await userModel.listByMailbox(asked)).map(({ id }) => id).sort()).toEqual([newId, oldId].sort());
    expect(await userModel.listByMailbox(typed, ["restricted"])).toEqual([]);
    await userModel.User.updateOne({ id: oldId }, { accountId: `google:${oldId}Ab` });
    expect(await userModel.listByMailbox(`google:${oldId}ab`)).toEqual([]);
  });

  it("moves one of two accounts onto an id or a number both ask for at the same moment", async () => {
    const agents = [await userSpec.getUserAgentWithPassword(), await userSpec.getUserAgentWithPassword()];
    const [accountId, phone] = [userSpec.testEmail(), "010-7777-0002"];
    for (const move of [
      async (userId: string) => await userModel.setAccountIdInActiveUser(userId, accountId),
      async (userId: string) => await userModel.setPhoneInActiveUser(userId, phone),
    ]) {
      const answers = await Promise.allSettled(agents.map(async ({ user }) => await move(user.id)));
      expect(answers.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    }
  });

  it("counts every badge added or taken away at the same moment, and none below zero", async () => {
    const { user } = await userSpec.getUserAgentWithPassword();
    const countAfter = async (times: number, change: (userId: string) => Promise<unknown>) => {
      await Promise.all(Array.from({ length: times }, async () => await change(user.id)));
      return (await userModel.User.pickById(user.id)).badgeCount;
    };
    expect(await countAfter(10, async (userId) => await userService.addBadgeCount(userId))).toBe(10);
    expect(await countAfter(12, async (userId) => await userService.subBadgeCount(userId))).toBe(0);
  });
});

describe("Signing out", () => {
  type Jar = Map<string, string>;
  const post = async (path: string, body: object | null, jar: Jar) => {
    const url = path.includes("/") ? path : `user/${path}`;
    const answer = await globalThis.fetch(`http://localhost:${process.env.PORT}${getApiPrefix()}/${url}`, {
      method: "POST",
      headers: {
        cookie: [...jar].map((entry) => entry.join("=")).join("; "),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { answer, keepIn: (target: Jar) => keepCookies(target, answer) };
  };
  const keepCookies = (jar: Jar, answer: Response) => {
    for (const line of answer.headers.getSetCookie()) {
      const [pair = "", ...attributes] = line.split("; ");
      const at = pair.indexOf("=");
      if (attributes.includes("Max-Age=0")) jar.delete(pair.slice(0, at));
      else jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
  };
  const browserOf = ({ accessToken }: userSpec.UserAgent): Jar =>
    new Map([
      [authTokenKey(), accessToken.jwt],
      [userRefreshTokenKey(), accessToken.refreshToken ?? ""],
    ]);
  const isSignedIn = async (agent: userSpec.UserAgent, jar: Jar) => {
    const jwt = jar.get(authTokenKey());
    return !!jwt && (await (agent.fetch.clone({ jwt }) as typeof sharedFetch).getSelf())?.id === agent.user.id;
  };
  //? The harness signs in as a caller without cookies, whose access token lives seven days instead of an hour.
  const passAccessToken = () => setSystemTime(dayjs().add(8, "day").toDate());
  afterEach(() => setSystemTime());

  it("stays signed out when the refresh the page had already sent is answered after it", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const jar = browserOf(agent);
    passAccessToken();
    expect(await isSignedIn(agent, jar)).toBe(false);
    const refresh = await post("refreshJwt", { refreshToken: null, attemptId: "woken-page" }, jar);
    expect(refresh.answer.ok).toBe(true);
    (await post("signoutUser", { pushDeviceId: null }, jar)).keepIn(jar);
    expect(jar.size).toBe(0);
    refresh.keepIn(jar);
    expect(await isSignedIn(agent, jar)).toBe(false);
    expect((await post("refreshJwt", { refreshToken: null }, jar)).answer.ok).toBe(false);
  });

  it("ends the phone app's session and its pushes by the refresh token the app hands over", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const { refreshToken } = agent.accessToken;
    const device = { token: crypto.randomUUID(), provider: "fcm", platform: "android", deviceId: crypto.randomUUID() };
    const { userModel } = await liveUserService(agent);
    await userModel.addNotiDeviceToken(agent.user.id, device as never);
    passAccessToken();
    await post("signoutUser", { pushDeviceId: device.deviceId, refreshToken }, new Map());
    expect((await userModel.getNotiInfo(agent.user.id))?.deviceTokens ?? []).toHaveLength(0);
    expect((await post("refreshJwt", { refreshToken }, new Map())).answer.ok).toBe(false);
  });

  describe("where a member and an administrator are both signed in", () => {
    const waysOut = [
      ["signoutUser", { pushDeviceId: null }],
      ["admin/signoutAdmin", {}],
      ["leaveAndSignoutSelf", { leaveInfo: null, pushDeviceId: null }],
    ] as const;
    const consoleSignin = async ({ fetch, adminInput, password }: adminSpec.AdminAgent) =>
      await fetch.signinAdmin(adminInput.accountId, password);
    const bothOf = async (acting?: adminSpec.AdminAgent) => {
      const operator = acting ?? (await adminAgentOnce());
      const member = await userSpec.getUserAgentWithPassword();
      const { jwt, refreshToken } = await member.fetch.refreshAdminJwt((await consoleSignin(operator)).refreshToken);
      return { member, operator, jwt, adminRefreshToken: refreshToken ?? "" };
    };
    const isRefused = async (path: string, refreshToken: string | null | undefined) =>
      !!refreshToken && !(await post(path, { refreshToken }, new Map())).answer.ok;
    const areBothEnded = async ({ member, adminRefreshToken }: Both) =>
      (await isRefused("refreshJwt", member.accessToken.refreshToken)) &&
      (await isRefused("admin/refreshAdminJwt", adminRefreshToken));
    type Both = Awaited<ReturnType<typeof bothOf>>;
    const jarOf = ({ member, jwt, adminRefreshToken }: Both): Jar =>
      browserOf(member).set(authTokenKey(), jwt).set(adminRefreshTokenKey(), adminRefreshToken);
    const loadPage = async (jar: Jar) => {
      const { SessionRenewal } = await import("@libs/shared/srvkit");
      const cookie = [...jar].map((entry) => entry.join("=")).join("; ");
      const lines = await SessionRenewal.setCookiesFor(new Request("http://localhost/en", { headers: { cookie } }));
      const headers = new Headers((lines ?? []).map((line): [string, string] => ["set-cookie", line]));
      keepCookies(jar, new Response(null, { headers }));
    };
    const whoIs = async ({ member }: Both, jwt: string | undefined) => {
      if (!jwt) return [];
      const held = member.fetch.clone({ jwt }) as typeof sharedFetch;
      return [(await held.getSelf())?.id, (await held.me())?.id].filter((id) => !!id);
    };

    for (const [path, body] of waysOut)
      it(`leaves nobody signed in after ${path}, at the next page load and for a token still held`, async () => {
        const both = await bothOf();
        const jar = jarOf(both);
        expect(await whoIs(both, jar.get(authTokenKey()))).toEqual([both.member.user.id, both.operator.admin.id]);
        const signedOut = await post(path, body, jar);
        expect(signedOut.answer.ok).toBe(true);
        signedOut.keepIn(jar);
        expect(jar.size).toBe(0);
        await loadPage(jar);
        expect(jar.size).toBe(0);
        expect(await whoIs(both, both.jwt)).toEqual([]);
        expect(await areBothEnded(both)).toBe(true);
      });

    it("answers a page from before the sign-out had a body, and one that sends more than it reads", async () => {
      for (const body of [null, {}, { sentByANewerPage: "token" }]) {
        const both = await bothOf();
        const jar = jarOf(both);
        const { answer, keepIn } = await post("admin/signoutAdmin", body, jar);
        expect(answer.ok).toBe(true);
        keepIn(jar);
        expect(jar.size).toBe(0);
      }
    });

    for (const path of ["signoutUser", "admin/signoutAdmin"])
      it(`ends both by the cookies alone when ${path} comes after the access token ran out`, async () => {
        const both = await bothOf();
        const jar = jarOf(both);
        passAccessToken();
        expect(await whoIs(both, both.jwt)).toEqual([]);
        (await post(path, {}, jar)).keepIn(jar);
        expect(jar.size).toBe(0);
        expect(await areBothEnded(both)).toBe(true);
      });

    for (const [path, bodyOf] of [
      ["signoutUser", (member: string, admin: string) => ({ refreshToken: member, adminRefreshToken: admin })],
      ["admin/signoutAdmin", (member: string, admin: string) => ({ refreshToken: admin, userRefreshToken: member })],
    ] as const)
      it(`ends both for a phone app that hands its refresh tokens to ${path}`, async () => {
        const both = await bothOf();
        await post(path, bodyOf(both.member.accessToken.refreshToken ?? "", both.adminRefreshToken), new Map());
        expect(await areBothEnded(both)).toBe(true);
      });

    it("ends the administrator beside a member who leaves from a phone app", async () => {
      const both = await bothOf();
      const { jwt } = both.member.accessToken;
      const leaving = both.member.fetch.clone({ jwt }) as typeof sharedFetch;
      await leaving.leaveAndSignoutSelf(null, null, both.adminRefreshToken);
      expect(await areBothEnded(both)).toBe(true);
    });

    it("signs a member out beside an administrator who was removed", async () => {
      const operator = await adminSpec.getPlainAdminAgent(await adminAgentOnce());
      const both = await bothOf(operator);
      const jar = jarOf(both);
      await (await adminAgentOnce()).fetch.removeAdmin(operator.admin.id);
      const { answer, keepIn } = await post("signoutUser", {}, jar);
      expect(answer.ok).toBe(true);
      keepIn(jar);
      expect(jar.size).toBe(0);
      expect(await areBothEnded(both)).toBe(true);
    });

    it("leaves an administrator who acted as a member alone in the browser once the member's token ran out", async () => {
      const operator = await adminAgentOnce();
      const member = await userSpec.getUserAgentWithPassword();
      const { jwt } = await operator.fetch.getAccessTokenByAdmin(member.user.id);
      const adminRefreshToken = (await consoleSignin(operator)).refreshToken ?? "";
      const jar: Jar = new Map([
        [authTokenKey(), jwt],
        [adminRefreshTokenKey(), adminRefreshToken],
      ]);
      passAccessToken();
      await loadPage(jar);
      expect(await whoIs({ member, operator, jwt, adminRefreshToken }, jar.get(authTokenKey()))).toEqual([
        operator.admin.id,
      ]);
    });

    it("brings an administrator who acts as a member back beside the member, until either one signs out", async () => {
      for (const path of ["signoutUser", "admin/signoutAdmin"]) {
        const operator = await adminAgentOnce();
        const member = await userSpec.getUserAgentWithPassword();
        const taken = await operator.fetch.getAccessTokenByAdmin(member.user.id);
        const adminRefreshToken = (await consoleSignin(operator)).refreshToken ?? "";
        const both = { member, operator, jwt: taken.jwt, adminRefreshToken };
        const jar: Jar = new Map([
          [authTokenKey(), taken.jwt],
          [adminRefreshTokenKey(), both.adminRefreshToken],
        ]);
        expect(await whoIs(both, taken.jwt)).toEqual([member.user.id]);
        await loadPage(jar);
        expect(await whoIs(both, jar.get(authTokenKey()))).toEqual([member.user.id, operator.admin.id]);
        (await post(path, {}, jar)).keepIn(jar);
        await loadPage(jar);
        expect(jar.size).toBe(0);
        expect(await whoIs(both, taken.jwt)).toEqual([]);
        expect((await post("refreshJwt", { refreshToken: member.accessToken.refreshToken }, new Map())).answer.ok).toBe(
          true,
        );
      }
    });
  });

  it("signs a phone in again that dropped its access cookie and kept the refresh cookie", async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    const { SessionRenewal } = await import("@libs/shared/srvkit");
    const cookie = `${userRefreshTokenKey()}=${agent.accessToken.refreshToken}`;
    const lines = await SessionRenewal.setCookiesFor(new Request("http://localhost/en", { headers: { cookie } }));
    const jar: Jar = new Map();
    keepCookies(
      jar,
      new Response(null, { headers: (lines ?? []).map((line): [string, string] => ["set-cookie", line]) }),
    );
    expect(await isSignedIn(agent, jar)).toBe(true);
  });
});

describe("Signup Token", () => {
  let fetch: typeof sharedFetch;
  let userService: srv.UserService;
  const agreedOf = async (userId: string) =>
    (await userService.userModel.User.findById(userId, { agreePolicies: true }))?.agreePolicies ?? [];
  beforeAll(async () => {
    fetch = await getOrSetupSignalTestFetch<typeof sharedFetch>();
    userService = await liveUserService(await userSpec.getUserAgentWithPassword());
  });

  it("refuses every sign-up step without the draft's own token", async () => {
    const victim = await fetch.generatePrepareUser(null);
    const attacker = await fetch.generatePrepareUser(null);
    const accountId = `${crypto.randomUUID().slice(0, 8)}@signup.test`;
    await expect(fetch.setAccountIdInPrepareUser(victim.userId, accountId, attacker.signupToken)).rejects.toThrow();
    await expect(fetch.setAccountIdInPrepareUser(victim.userId, accountId, "forged")).rejects.toThrow();
    await expect(fetch.activateUser(victim.userId, attacker.signupToken)).rejects.toThrow();
    await expect(
      fetch.activateUserWithAgreePolicies(victim.userId, ["privacy"], attacker.signupToken),
    ).rejects.toThrow();
    await fetch.setAccountIdInPrepareUser(victim.userId, accountId, victim.signupToken);
  });

  it("activates with the policies agreed on the same screen, and writes neither while the draft proved nothing", async () => {
    const { userId, signupToken } = await fetch.generatePrepareUser(null);
    const accountId = userSpec.testEmail();
    const policies = ["privacy", "termsofservice"];
    await fetch.setAccountIdInPrepareUser(userId, accountId, signupToken);
    await fetch.setPasswordInPrepareUser(userId, accountId, sample.string({ length: 12 }), signupToken);
    await expect(fetch.activateUserWithAgreePolicies(userId, policies, signupToken)).rejects.toThrow(
      /signupNotVerified/,
    );
    expect(await agreedOf(userId)).toEqual([]);
    await fetch.requestEmailCodeInPrepareUser(userId, signupToken);
    await fetch.verifyEmailInPrepareUser(userId, userSpec.testEmailCode, signupToken);
    expect((await fetch.activateUserWithAgreePolicies(userId, policies, signupToken)).jwt).toBeTruthy();
    expect(await agreedOf(userId)).toEqual(policies);
    expect((await fetch.user(userId)).status).toBe("active");
  });

  it("resumes the draft its token names and opens a new one once that draft is active", async () => {
    const opened = await fetch.generatePrepareUser(null);
    const resumed = await fetch.generatePrepareUser(opened.signupToken);
    expect(resumed.userId).toBe(opened.userId);
    await fetch.setAccountIdInPrepareUser(resumed.userId, userSpec.testEmail(), resumed.signupToken);
    await fetch.requestEmailCodeInPrepareUser(resumed.userId, resumed.signupToken);
    await fetch.verifyEmailInPrepareUser(resumed.userId, userSpec.testEmailCode, resumed.signupToken);
    await fetch.activateUser(resumed.userId, resumed.signupToken);
    const reopened = await fetch.generatePrepareUser(resumed.signupToken);
    expect(reopened.userId).not.toBe(opened.userId);
    await expect(fetch.activateUser(opened.userId, resumed.signupToken)).rejects.toThrow();
  });

  it("purges a draft nothing was entered in, a day after its last token ended", async () => {
    const userService = getLiveService<srv.UserService>("user");
    const { userModel } = userService;
    const summaryService = getLiveService<srv.SummaryService>("summary");
    const adminAgent = await adminAgentOnce();
    const abandoned = await userService.openSignup();
    const resumed = await userService.openSignup();
    const made = await adminAgent.fetch.createUser({ nickname: "invited", images: [] });
    const member = await userSpec.getUserAgentWithPassword();
    const isStored = async (id: string) => !!(await userModel.User.findById(id, { id: true }, { withRemoved: true }));
    const draftNumOf = async () => [
      await userModel.countByStatuses(["prepare"]),
      (await summaryService.getActiveSummary()).prepareUser,
    ];
    const start = dayjs();
    try {
      setSystemTime(start.add(23, "hour").toDate());
      expect((await fetch.generatePrepareUser(resumed.signupToken)).userId).toBe(resumed.userId);
      setSystemTime(start.add(47, "hour").toDate());
      await runInternal("user", "purgeEndedSignups");
      expect(await isStored(abandoned.userId)).toBe(true);
      const [drafts, counted] = await draftNumOf();
      setSystemTime(start.add(49, "hour").toDate());
      await runInternal("user", "purgeEndedSignups");
      expect(await isStored(abandoned.userId)).toBe(false);
      for (const id of [resumed.userId, made.id, member.user.id]) expect(await isStored(id)).toBe(true);
      const { signupEndsAt } = (await userModel.User.pickById(member.user.id, { signupEndsAt: true })) as {
        signupEndsAt?: unknown;
      };
      expect(signupEndsAt).toBeFalsy();
      const [draftsLeft, countedLeft] = await draftNumOf();
      expect(drafts - draftsLeft).toBeGreaterThan(0);
      expect(counted - countedLeft).toBe(drafts - draftsLeft);
      setSystemTime(start.add(72, "hour").toDate());
      await runInternal("user", "purgeEndedSignups");
      expect(await isStored(resumed.userId)).toBe(false);
    } finally {
      setSystemTime();
    }
  });

  it("purges no draft somebody entered anything in, so an administrator can still open it", async () => {
    const userService = getLiveService<srv.UserService>("user");
    const { userModel } = userService;
    const adminAgent = await adminAgentOnce();
    const accountId = userSpec.testEmail();
    const password = sample.string({ length: 12 });
    const phoneOf = () =>
      `010-${String(Math.floor(Math.random() * 1e8))
        .padStart(8, "0")
        .replace(/(.{4})/, "$1-")}`;
    const waiting = await userService.openSignup();
    await fetch.setAccountIdInPrepareUser(waiting.userId, accountId, waiting.signupToken);
    await fetch.setPasswordInPrepareUser(waiting.userId, accountId, password, waiting.signupToken);
    await expect(fetch.activateUser(waiting.userId, waiting.signupToken)).rejects.toThrow(/signupNotVerified/);
    const steps: Record<string, (draft: cnst.SignupTicket) => Promise<unknown>> = {
      policies: async (draft) =>
        await fetch.setAgreePoliciesOfPrepareUser(draft.userId, ["privacy"], draft.signupToken),
      nickname: async (draft) => await fetch.setNicknameOfPrepareUser(draft.userId, "waiting", draft.signupToken),
      name: async (draft) => await fetch.setNameOfPrepareUser(draft.userId, "Ann Lee", draft.signupToken),
      address: async (draft) =>
        await fetch.setAccountIdInPrepareUser(draft.userId, userSpec.testEmail(), draft.signupToken),
      phone: async (draft) => await userModel.setPhoneInPrepareUser(draft.userId, phoneOf()),
      provider: async (draft) => await userModel.setSsoInPrepareUser(draft.userId, `github:${draft.userId}`, "github"),
      wallet: async (draft) => await userModel.User.updateOne({ id: draft.userId }, { verifies: ["wallet"] }),
    };
    const drafts = new Map([["password", waiting.userId]]);
    for (const [step, take] of Object.entries(steps)) {
      const draft = await userService.openSignup();
      await Bun.sleep(2);
      await take(draft);
      drafts.set(step, draft.userId);
    }
    //? The address lands in the request that opens the draft, so within the millisecond the row is made in.
    const atOnce = await fetch.generatePrepareUserWithAccountId(userSpec.testEmail(), false);
    const { createdAt } = await userModel.getUser(atOnce.userId);
    await userModel.User.updateOne({ id: atOnce.userId }, { updatedAt: createdAt }, { touch: false });
    expect((await userModel.getUser(atOnce.userId)).updatedAt.valueOf()).toBe(createdAt.valueOf());
    drafts.set("address at once", atOnce.userId);
    const start = dayjs();
    try {
      setSystemTime(start.add(30, "day").toDate());
      await runInternal("user", "purgeEndedSignups");
    } finally {
      setSystemTime();
    }
    const kept: string[] = [];
    for (const [step, id] of drafts) if (await userModel.findPrepareUser(id)) kept.push(step);
    expect(kept).toEqual([...drafts.keys()]);
    expect((await adminAgent.fetch.activateUserByAdmin(waiting.userId)).status).toBe("active");
    expect((await fetch.signinWithPassword(accountId, password)).jwt).toBeTruthy();
  });

  it("lets another sign-up take the address and the number an ended draft holds", async () => {
    const userService = getLiveService<srv.UserService>("user");
    const { userModel } = userService;
    const [accountId, phone] = [userSpec.testEmail(), userSpec.testPhones[5] ?? ""];
    const ended = await userService.openSignup();
    await fetch.setAccountIdInPrepareUser(ended.userId, accountId, ended.signupToken);
    await fetch.setPhoneInPrepareUser(ended.userId, phone, "dummy", ended.signupToken);
    const next = await fetch.generatePrepareUserWithAccountId(accountId, true);
    await fetch.verifyEmailInPrepareUser(next.userId, userSpec.testEmailCode, next.signupToken);
    await fetch.setPhoneInPrepareUser(next.userId, phone, "dummy", next.signupToken);
    await fetch.verifyPhoneInPrepareUser(next.userId, phone, userSpec.testPhoneCode, next.signupToken);
    await fetch.activateUser(next.userId, next.signupToken);
    expect(await userModel.findIdByAccountId(accountId, ["active"])).toBe(next.userId);
    expect(await userModel.findIdByPhone(phone, ["active"])).toBe(next.userId);
  });

  //? An SSR page can read neither cookie, so it sends the token argument empty and the browser's cookie carries the draft.
  it("hands the token over as an HttpOnly cookie, takes it in place of an empty argument and expires it at activation", async () => {
    const post = (path: string, body: object, cookie?: string) =>
      globalThis.fetch(`http://localhost:${process.env.PORT}${getApiPrefix()}/user/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
        body: JSON.stringify(body),
      });
    const signupCookieOf = (response: Response) =>
      response.headers.getSetCookie().find((entry) => /^(__Host-)?signupToken=/.test(entry));
    const opened = await post("generatePrepareUser", { signupToken: null });
    const issued = signupCookieOf(opened);
    expect(issued).toContain("HttpOnly");
    const { userId } = (await opened.json()) as { userId: string };
    const cookie = issued?.split(";")[0] ?? "";
    const accountId = userSpec.testEmail();
    expect((await post("setAccountIdInPrepareUser", { userId, accountId, signupToken: "" })).ok).toBe(false);
    expect((await post("setAccountIdInPrepareUser", { userId, accountId, signupToken: "" }, cookie)).ok).toBe(true);
    const resumed = await post("generatePrepareUser", { signupToken: null }, cookie);
    expect(((await resumed.json()) as { userId: string }).userId).toBe(userId);
    await fetch.requestEmailCodeInPrepareUser(userId, cookie.slice(cookie.indexOf("=") + 1));
    await fetch.verifyEmailInPrepareUser(userId, userSpec.testEmailCode, cookie.slice(cookie.indexOf("=") + 1));
    const activated = await globalThis.fetch(
      `http://localhost:${process.env.PORT}${getApiPrefix()}/user/activateUser/${userId}`,
      {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ signupToken: "" }),
      },
    );
    expect(activated.ok).toBe(true);
    expect(signupCookieOf(activated)).toContain("Max-Age=0");
    expect(activated.headers.getSetCookie().some((entry) => entry.includes("HttpOnly") && /jwt:/.test(entry))).toBe(
      true,
    );
  });

  it("refuses a typed accountId that is not an email address, or that is shaped like an SSO id", async () => {
    const { userId, signupToken } = await fetch.generatePrepareUser(null);
    for (const accountId of ["plain-name", `github:${Date.now()}`])
      await expect(fetch.setAccountIdInPrepareUser(userId, accountId, signupToken)).rejects.toThrow(
        /signupAccountIdNotEmail/,
      );
  });

  //? The harness boots with no `signup` option, so the default applies until the test swaps the live policy's set.
  it("activates an unproven address with a phone verify only when the app takes any identity verify", async () => {
    const { userId, signupToken } = await fetch.generatePrepareUser(null);
    await fetch.setAccountIdInPrepareUser(userId, userSpec.testEmail(), signupToken);
    const digits = () => String(Math.floor(Math.random() * 1e4)).padStart(4, "0");
    const phone = `010-${digits()}-${digits()}`;
    await userService.userModel.setPhoneInPrepareUser(userId, phone);
    await userService.userModel.verifyPhoneInPrepareUser(userId, phone);
    await expect(fetch.activateUser(userId, signupToken)).rejects.toThrow(/signupNotVerified/);
    const policy = userService.signupPolicy;
    const { activateVerifies } = policy;
    policy.activateVerifies = [...cnst.Verify.provesIdentity];
    try {
      expect((await fetch.activateUser(userId, signupToken)).jwt).toBeTruthy();
    } finally {
      policy.activateVerifies = activateVerifies;
    }
  });

  it("activates a GitHub draft on its github verify, since `github:<id>` names no address", async () => {
    const { userId, signupToken } = await fetch.generatePrepareUser(null);
    await userService.userModel.setSsoInPrepareUser(userId, `github:${Date.now()}`, "github");
    expect((await fetch.activateUser(userId, signupToken)).jwt).toBeTruthy();
  });

  it("activates a draft that names no accountId on an identity verify, since it claims no address", async () => {
    const { userId, signupToken } = await fetch.generatePrepareUser(null);
    await expect(fetch.activateUser(userId, signupToken)).rejects.toThrow(/signupNotVerified/);
    const digits = () => String(Math.floor(Math.random() * 1e4)).padStart(4, "0");
    const phone = `010-${digits()}-${digits()}`;
    await userService.userModel.setPhoneInPrepareUser(userId, phone);
    await userService.userModel.verifyPhoneInPrepareUser(userId, phone);
    expect((await fetch.activateUser(userId, signupToken)).jwt).toBeTruthy();
  });
});

describe("SSO Sign-up", () => {
  let fetch: typeof sharedFetch;
  let userService: srv.UserService;
  let signService: srv.SignService;
  const githubAccountId = () => `github:${Math.floor(Math.random() * 1e12)}`;
  const liveUserService = async () => {
    const { UserService } = await import("../srv");
    const prototype = UserService.prototype;
    const original = prototype.openSignup;
    const reached: { instance?: srv.UserService } = {};
    prototype.openSignup = async function (this: srv.UserService, signupToken?: string | null) {
      reached.instance = this;
      return await original.call(this, signupToken);
    };
    try {
      await fetch.generatePrepareUser(null);
    } finally {
      prototype.openSignup = original;
    }
    if (!reached.instance) throw new Error("the live user service was not reached through generatePrepareUser");
    return reached.instance;
  };
  const liveSignService = async () => {
    const { SignService } = await import("../srv");
    const prototype = SignService.prototype;
    const original = prototype.userExistsHasPhone;
    const reached: { instance?: srv.SignService } = {};
    prototype.userExistsHasPhone = async function (this: srv.SignService, phone: string) {
      reached.instance = this;
      return await original.call(this, phone);
    };
    try {
      await fetch.userExistsHasPhone("010-9999-0002");
    } finally {
      prototype.userExistsHasPhone = original;
    }
    if (!reached.instance) throw new Error("the live sign service was not reached through userExistsHasPhone");
    return reached.instance;
  };
  //? The provider round trip is replaced by a fixed identity; everything from the hand-off on is the real path.
  const ssoSignin = async (
    ssoType: cnst.SsoType["value"],
    accountId: string,
    legacyAccountId?: string,
    verifiedEmails: string[] = [],
    appleRefreshToken?: string,
  ) => {
    const codeVerifier = `${crypto.randomUUID()}${crypto.randomUUID()}`;
    const state = await signService.startNativeSso(ssoType, {
      callbackScheme: signService.nativeSsoPolicy.callbackSchemes[0] ?? "shared",
      codeChallenge: OAuthPkce.challengeOf(codeVerifier),
      nonce: "sso-signup-test",
      origin: "https://signup.test",
      lang: "en",
      returnPage: false,
    });
    const start = await signService.takeNativeSso(state);
    if (!start) throw new Error("the native sign-in start was not stored");
    const result = await signService.handOffNativeSso(start, async () => ({
      accountId,
      nickname: "",
      legacyAccountId,
      verifiedEmails,
      appleRefreshToken,
    }));
    if (!("code" in result)) throw new Error(result.error);
    return await fetch.exchangeSsoCode(result.code, codeVerifier);
  };
  const verifiesOf = async (userId: string) => (await fetch.user(userId)).verifies;
  const ssoVerifiesOf = (verifies: string[]) =>
    verifies.filter((verify) => (cnst.SsoType.values as readonly string[]).includes(verify));
  beforeAll(async () => {
    fetch = await getOrSetupSignalTestFetch<typeof sharedFetch>();
    userService = await liveUserService();
    signService = await liveSignService();
  });

  it("leaves no SSO, email or password verify on a draft an email SSO opened once its accountId changes", async () => {
    const accountId = userSpec.testEmail();
    const draft = await ssoSignin("google", accountId);
    if (!draft.prepareUserId || !draft.signupToken) throw new Error("the sign-in opened no draft");
    await userService.userModel.verifyEmailInPrepareUser(draft.prepareUserId, accountId);
    await fetch.setPasswordInPrepareUser(
      draft.prepareUserId,
      accountId,
      sample.string({ length: 12 }),
      draft.signupToken,
    );
    expect([...(await verifiesOf(draft.prepareUserId))].sort()).toEqual(["email", "google", "password"]);

    await fetch.setAccountIdInPrepareUser(draft.prepareUserId, userSpec.testEmail(), draft.signupToken);
    expect(await verifiesOf(draft.prepareUserId)).toEqual([]);
  });

  it("keeps the token of the latest Apple sign-in out of every answer, and revokes it at Apple once the account is gone", async () => {
    const revoke = spyOn(SsoProvider, "revokeApple").mockResolvedValueOnce(true);
    try {
      const appleId = `apple:${crypto.randomUUID()}`;
      const draft = await ssoSignin("apple", appleId, undefined, [], "first-token");
      if (!draft.prepareUserId || !draft.signupToken) throw new Error("the sign-in opened no draft");
      const { userModel } = userService;
      expect(await userModel.findAppleRefreshToken(draft.prepareUserId)).toBe("first-token");
      const { jwt } = await fetch.activateUser(draft.prepareUserId, draft.signupToken);
      await ssoSignin("apple", appleId, undefined, [], "latest-token");
      const appleFetch = fetch.clone({ jwt }) as typeof sharedFetch;
      expect(JSON.stringify(await appleFetch.getSelf())).not.toContain("latest-token");

      expect(revoke).not.toHaveBeenCalled();
      await appleFetch.leaveSelf(null);
      expect(revoke.mock.calls).toEqual([["latest-token"]]);
      await until(async () => !(await userModel.findAppleRefreshToken(draft.prepareUserId ?? "")));
    } finally {
      revoke.mockRestore();
    }
  });

  it("refuses a draft that types another account's SSO id, so the victim's sign-in opens their own draft", async () => {
    const victimAccountId = githubAccountId();
    const attacker = await ssoSignin("github", githubAccountId());
    if (!attacker.prepareUserId || !attacker.signupToken) throw new Error("the attacker's sign-in opened no draft");
    expect(await verifiesOf(attacker.prepareUserId)).toContain("github");

    await expect(
      fetch.setAccountIdInPrepareUser(attacker.prepareUserId, victimAccountId, attacker.signupToken),
    ).rejects.toThrow(/signupAccountIdNotEmail/);
    expect(ssoVerifiesOf(await verifiesOf(attacker.prepareUserId))).toEqual(["github"]);

    const victim = await ssoSignin("github", victimAccountId);
    expect(victim.jwt).toBeFalsy();
    expect(victim.prepareUserId).toBeTruthy();
    expect(victim.prepareUserId).not.toBe(attacker.prepareUserId);
  });

  it("keeps a phone verify across an accountId change", async () => {
    const { userId, signupToken } = await fetch.generatePrepareUser(null);
    const digits = () => String(Math.floor(Math.random() * 1e4)).padStart(4, "0");
    const phone = `010-${digits()}-${digits()}`;
    await userService.userModel.setPhoneInPrepareUser(userId, phone);
    await userService.userModel.verifyPhoneInPrepareUser(userId, phone);
    const accountId = userSpec.testEmail();
    await fetch.setAccountIdInPrepareUser(userId, accountId, signupToken);
    await userService.userModel.verifyEmailInPrepareUser(userId, accountId);
    expect(await verifiesOf(userId)).toEqual(expect.arrayContaining(["phone", "email"]));

    await fetch.setAccountIdInPrepareUser(userId, userSpec.testEmail(), signupToken);
    expect(await verifiesOf(userId)).toEqual(["phone"]);
  });

  it("drops every email proof but keeps phone and password when an active account moves to a new address", async () => {
    const { userId, signupToken } = await fetch.generatePrepareUser(null);
    const digits = () => String(Math.floor(Math.random() * 1e4)).padStart(4, "0");
    const phone = `010-${digits()}-${digits()}`;
    await userService.userModel.setPhoneInPrepareUser(userId, phone);
    await userService.userModel.verifyPhoneInPrepareUser(userId, phone);
    const accountId = userSpec.testEmail();
    await fetch.setAccountIdInPrepareUser(userId, accountId, signupToken);
    await fetch.requestEmailCodeInPrepareUser(userId, signupToken);
    await fetch.verifyEmailInPrepareUser(userId, userSpec.testEmailCode, signupToken);
    await fetch.setPasswordInPrepareUser(userId, accountId, sample.string({ length: 12 }), signupToken);
    await fetch.activateUser(userId, signupToken);
    expect(await userService.listVerifiedEmails(userId)).toEqual([accountId]);

    await userService.setAccountId(userId, userSpec.testEmail());
    expect([...(await verifiesOf(userId))].sort()).toEqual(["password", "phone"]);
    expect(await userService.listVerifiedEmails(userId)).toEqual([]);
  });

  it("keeps the provider's verify and drops an email proof when the provider renames the account id", async () => {
    const legacyAccountId = userSpec.testEmail();
    const draft = await ssoSignin("kakao", legacyAccountId);
    if (!draft.prepareUserId || !draft.signupToken) throw new Error("the sign-in opened no draft");
    await userService.userModel.verifyEmailInPrepareUser(draft.prepareUserId, legacyAccountId);
    await fetch.activateUser(draft.prepareUserId, draft.signupToken);
    expect([...(await verifiesOf(draft.prepareUserId))].sort()).toEqual(["email", "kakao"]);

    const renamedAccountId = userSpec.testEmail();
    expect((await ssoSignin("kakao", renamedAccountId, legacyAccountId, [legacyAccountId])).jwt).toBeTruthy();
    expect(await verifiesOf(draft.prepareUserId)).toEqual(["kakao"]);
    expect(await userService.listVerifiedEmails(draft.prepareUserId)).toEqual([renamedAccountId]);
  });

  //? A legacy GitHub row is keyed by the login, which GitHub frees on a rename and hands to whoever registers it next.
  const legacyGithubRow = async (verifiedEmails: string[]) => {
    const { userId } = await fetch.generatePrepareUser(null);
    const login = `login-${crypto.randomUUID().slice(0, 8)}`;
    await userService.userModel.User.updateOne(
      { id: userId },
      { accountId: login, verifies: ["github"], verifiedEmails, status: "active" },
    );
    return { userId, login };
  };

  it("keeps a legacy login row when the GitHub account signing in has verified none of its addresses", async () => {
    const { userId, login } = await legacyGithubRow([userSpec.testEmail()]);
    const newcomer = await ssoSignin("github", githubAccountId(), login, [userSpec.testEmail()]);
    expect(newcomer.jwt).toBeFalsy();
    expect(newcomer.prepareUserId).toBeTruthy();
    expect(newcomer.prepareUserId).not.toBe(userId);
    expect(await userService.userModel.getAccountId(userId)).toBe(login);
  });

  it("moves a legacy login row onto the numeric id when GitHub verified an address the row holds", async () => {
    const email = userSpec.testEmail();
    const { userId, login } = await legacyGithubRow([email]);
    const accountId = githubAccountId();
    expect((await ssoSignin("github", accountId, login, [email.toUpperCase()])).jwt).toBeTruthy();
    expect(await userService.userModel.getAccountId(userId)).toBe(accountId);
  });

  it("keeps a verify earned for the accountId the draft submits again, and refuses a typed SSO id", async () => {
    const ssoAccountId = githubAccountId();
    const sso = await ssoSignin("github", ssoAccountId);
    const { userId, signupToken } = await fetch.generatePrepareUser(null);
    const accountId = userSpec.testEmail();
    await fetch.setAccountIdInPrepareUser(userId, accountId, signupToken);
    await userService.userModel.verifyEmailInPrepareUser(userId, accountId);
    await fetch.setAccountIdInPrepareUser(userId, accountId, signupToken);
    expect(await verifiesOf(userId)).toContain("email");
    if (!sso.prepareUserId || !sso.signupToken) throw new Error("the sign-in opened no draft");
    await expect(fetch.setAccountIdInPrepareUser(sso.prepareUserId, ssoAccountId, sso.signupToken)).rejects.toThrow(
      /signupAccountIdNotEmail/,
    );
    expect(await verifiesOf(sso.prepareUserId)).toContain("github");
  });

  it("drops a password typed into a draft when the draft takes a provider's identity, under a new id or the same one", async () => {
    const hashOf = async (userId: string) =>
      ((await userService.userModel.User.pickById(userId, { password: true })) as { password?: string }).password ??
      null;
    for (const takesSameId of [false, true]) {
      const { userId, signupToken } = await fetch.generatePrepareUser(null);
      const typed = userSpec.testEmail();
      await fetch.setAccountIdInPrepareUser(userId, typed, signupToken);
      await fetch.setPasswordInPrepareUser(userId, typed, "planted-pw-1234", signupToken);
      expect(await hashOf(userId)).toBeTruthy();
      const ssoAccountId = takesSameId ? typed : userSpec.testEmail();
      await userService.userModel.setSsoInPrepareUser(userId, ssoAccountId, "google");
      expect([takesSameId, await hashOf(userId)]).toEqual([takesSameId, null]);
      expect(await verifiesOf(userId)).toEqual(["google"]);
      await userService.activateUserByAdmin(userId);
      const stranger = fetch.clone() as typeof sharedFetch;
      await expect(stranger.signinWithPassword(ssoAccountId, "planted-pw-1234")).rejects.toThrow(/invalidCredentials/);
    }
  });

  it("drops the first provider's verify when a draft signs in with a second one", async () => {
    const first = await ssoSignin("github", githubAccountId());
    if (!first.prepareUserId) throw new Error("the sign-in opened no draft");
    await userService.userModel.setSsoInPrepareUser(first.prepareUserId, userSpec.testEmail(), "google");
    expect(await verifiesOf(first.prepareUserId)).toEqual(["google"]);
  });
});

describe("Cookie-only Web Sessions", () => {
  interface TokenBody {
    jwt?: string;
    refreshToken?: string;
  }
  let fetch: typeof sharedFetch;
  const asking = sessionTokenContract.makeHeaders();
  const url = (path: string) => `http://localhost:${process.env.PORT}${getApiPrefix()}/user/${path}`;
  const post = (path: string, body: object, headers: Record<string, string> = {}) =>
    globalThis.fetch(url(path), {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  const selfIdOf = async (cookie: string) => {
    const self = (await (await globalThis.fetch(url("getSelf"), { headers: { cookie } })).json()) as {
      id?: string;
    } | null;
    return self?.id ?? null;
  };
  const setCookiesOf = (response: Response) =>
    response.headers.getSetCookie().filter((entry) => !entry.includes("Max-Age=0"));
  const cookieOf = (response: Response) =>
    setCookiesOf(response)
      .map((entry) => entry.split(";")[0])
      .join("; ");
  const sessionCookieOf = (response: Response) =>
    setCookiesOf(response).find((entry) => /^(__Host-)?jwt:[^=.]+=/.test(entry) && entry.includes("HttpOnly"));
  const refreshCookieOf = (response: Response) =>
    setCookiesOf(response).find((entry) => /^(__Host-)?userRefreshToken:/.test(entry) && entry.includes("HttpOnly"));
  const claimsOf = (response: Response) => {
    const claims = setCookiesOf(response).find((entry) => /^(__Host-)?jwt:[^=]+\.claims=/.test(entry)) ?? "";
    const [pair = ""] = claims.split(";");
    return decodeJwtPayload<{ exp: number; iat: number }>(decodeURIComponent(pair.slice(pair.indexOf("=") + 1)));
  };
  const withCookieOnly = async (cookieOnly: boolean, run: () => Promise<void>) => {
    const { WebSession } = await import("@libs/shared/srvkit");
    WebSession.configure({ cookieOnly });
    try {
      await run();
    } finally {
      WebSession.configure();
    }
  };
  const signup = async () => {
    const credentials = { accountId: userSpec.testEmail(), password: sample.string({ length: 12 }) };
    const { userId, signupToken } = await fetch.generatePrepareUser(null);
    await fetch.setAccountIdInPrepareUser(userId, credentials.accountId, signupToken);
    await fetch.requestEmailCodeInPrepareUser(userId, signupToken);
    await fetch.verifyEmailInPrepareUser(userId, userSpec.testEmailCode, signupToken);
    await fetch.setPasswordInPrepareUser(userId, credentials.accountId, credentials.password, signupToken);
    await fetch.activateUser(userId, signupToken);
    return { userId, credentials };
  };

  beforeAll(async () => {
    fetch = await getOrSetupSignalTestFetch<typeof sharedFetch>();
  });

  it("answers sign-in and refresh with the tokens in the body and in cookies once the app turns the option off", async () => {
    const { credentials } = await signup();
    await withCookieOnly(false, async () => {
      const signedIn = await post("signinWithPassword", credentials);
      const body = (await signedIn.json()) as TokenBody;
      expect(body.jwt).toBeTruthy();
      expect(body.refreshToken).toBeTruthy();
      expect(sessionCookieOf(signedIn)).toBeTruthy();
      expect(refreshCookieOf(signedIn)).toBeTruthy();
      const refreshed = await post("refreshJwt", { refreshToken: null }, { cookie: cookieOf(signedIn) });
      const rotated = (await refreshed.json()) as TokenBody;
      expect(rotated.jwt).toBeTruthy();
      expect(rotated.refreshToken).toBeTruthy();
      expect(sessionCookieOf(refreshed)).toBeTruthy();
    });
  });

  it("answers a page's sign-in and refresh with the session cookies alone in an app that names no session option", async () => {
    const { userId, credentials } = await signup();
    const signedIn = await post("signinWithPassword", credentials);
    expect(signedIn.ok).toBe(true);
    const body = (await signedIn.json()) as TokenBody;
    expect(body.jwt).toBe("");
    expect(body).not.toHaveProperty("refreshToken");
    expect(sessionCookieOf(signedIn)).toBeTruthy();
    expect(refreshCookieOf(signedIn)).toBeTruthy();
    expect(await selfIdOf(cookieOf(signedIn))).toBe(userId);

    const refreshed = await post("refreshJwt", { refreshToken: null }, { cookie: cookieOf(signedIn) });
    expect(refreshed.ok).toBe(true);
    const rotated = (await refreshed.json()) as TokenBody;
    expect(rotated.jwt).toBe("");
    expect(rotated).not.toHaveProperty("refreshToken");
    expect(refreshCookieOf(refreshed)).toBeTruthy();
    expect(refreshCookieOf(refreshed)).not.toBe(refreshCookieOf(signedIn));
    expect(await selfIdOf(cookieOf(refreshed))).toBe(userId);
  });

  it("keeps the tokens out of the body for a caller that holds the session cookie, whatever it asks for", async () => {
    const { credentials } = await signup();
    await withCookieOnly(true, async () => {
      const cookie = cookieOf(await post("signinWithPassword", credentials));
      for (const claim of [asking, { origin: "app://localhost" }, { ...asking, origin: "app://localhost" }]) {
        const refreshed = await post("refreshJwt", { refreshToken: null }, { ...claim, cookie });
        expect(refreshed.ok).toBe(true);
        const body = (await refreshed.json()) as TokenBody;
        expect(body.jwt).toBe("");
        expect(body).not.toHaveProperty("refreshToken");
        const signedIn = await post("signinWithPassword", credentials, { ...claim, cookie });
        expect(await signedIn.json()).toEqual({ jwt: "", expiresAt: expect.any(String) });
      }
    });
  });

  it("hands a caller with no cookie session the tokens in the body, and sets it no session cookie", async () => {
    const { userId, credentials } = await signup();
    await withCookieOnly(true, async () => {
      for (const claim of [asking, { origin: "app://localhost" }]) {
        const signedIn = await post("signinWithPassword", credentials, claim);
        const body = (await signedIn.json()) as TokenBody;
        expect(body.jwt).toBeTruthy();
        expect(body.refreshToken).toBeTruthy();
        expect(sessionCookieOf(signedIn)).toBeUndefined();
        expect(refreshCookieOf(signedIn)).toBeUndefined();
        const refreshed = await post("refreshJwt", { refreshToken: body.refreshToken }, claim);
        const rotated = (await refreshed.json()) as TokenBody;
        expect(rotated.jwt).toBeTruthy();
        expect(rotated.refreshToken).not.toBe(body.refreshToken);
        expect(sessionCookieOf(refreshed)).toBeUndefined();
      }
      const accessToken = await fetch.signinWithPassword(credentials.accountId, credentials.password);
      const signedIn = fetch.clone({ jwt: accessToken.jwt }) as typeof sharedFetch;
      expect((await signedIn.getSelf())?.id).toBe(userId);
      expect((await signedIn.refreshJwt(accessToken.refreshToken ?? null)).jwt).toBeTruthy();
    });
  });

  it("signs an access token for one hour, and renews an expired one from the refresh cookie alone", async () => {
    const { userId, credentials } = await signup();
    await withCookieOnly(true, async () => {
      setSystemTime(dayjs().subtract(2, "hour").toDate());
      let signedIn: Response;
      try {
        signedIn = await post("signinWithPassword", credentials);
      } finally {
        setSystemTime();
      }
      const { exp, iat } = claimsOf(signedIn);
      expect(lifetimeOf({ exp, iat })).toBe(60 * 60);
      expect(exp * 1000).toBeLessThan(Date.now());
      expect(await selfIdOf(cookieOf(signedIn))).toBeNull();

      const refreshed = await post("refreshJwt", { refreshToken: null }, { cookie: cookieOf(signedIn) });
      expect(refreshed.ok).toBe(true);
      expect(claimsOf(refreshed).exp * 1000).toBeGreaterThan(Date.now() + 55 * 60 * 1000);
      expect(await selfIdOf(cookieOf(refreshed))).toBe(userId);
    });
  });

  it("keeps seven days for a caller that holds its tokens itself and gives a browser one hour, at sign-in and refresh, with the option on or off", async () => {
    const { credentials } = await signup();
    const hour = 60 * 60;
    const bodySecondsOf = async (response: Response) =>
      lifetimeOf(decodeJwtPayload<{ exp: number; iat: number }>(((await response.json()) as TokenBody).jwt ?? ""));
    const ownHost = { ...asking, origin: `http://localhost:${process.env.PORT}` };
    const bothKinds = async () => {
      for (const claim of [asking, { origin: "app://localhost" }]) {
        const signedIn = await post("signinWithPassword", credentials, claim);
        const body = (await signedIn.clone().json()) as TokenBody;
        expect(await bodySecondsOf(signedIn)).toBe(7 * 24 * hour);
        const refreshed = await post("refreshJwt", { refreshToken: body.refreshToken }, claim);
        expect(await bodySecondsOf(refreshed)).toBe(7 * 24 * hour);
      }

      const signedIn = await post("signinWithPassword", credentials);
      expect(lifetimeOf(claimsOf(signedIn))).toBe(hour);
      let cookie = cookieOf(signedIn);
      for (const claim of [{}, asking, { origin: "app://localhost" }]) {
        const refreshed = await post("refreshJwt", { refreshToken: null }, { ...claim, cookie });
        expect(lifetimeOf(claimsOf(refreshed))).toBe(hour);
        cookie = cookieOf(refreshed);
      }
      expect(await bodySecondsOf(await post("signinWithPassword", credentials, ownHost))).toBe(hour);
    };

    await withCookieOnly(false, bothKinds);
    await withCookieOnly(true, bothKinds);
  });

  describe("a browser signed in as user and admin, one of whose sessions ended", () => {
    interface Claims {
      exp: number;
      self?: { id: string };
      me?: { id: string };
    }
    const adminUrl = (path: string) => `http://localhost:${process.env.PORT}${getApiPrefix()}/admin/${path}`;
    const postAdmin = (path: string, body: object, cookie: string) =>
      globalThis.fetch(adminUrl(path), {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify(body),
      });
    const jarAfter = (cookie: string, response: Response) => {
      const jar = new Map(cookie.split("; ").map((pair) => [pair.slice(0, pair.indexOf("=")), pair] as const));
      for (const entry of response.headers.getSetCookie()) {
        const [pair = ""] = entry.split(";");
        const name = pair.slice(0, pair.indexOf("="));
        if (entry.includes("Max-Age=0")) jar.delete(name);
        else jar.set(name, pair);
      }
      return [...jar.values()].join("; ");
    };
    const claimsIn = (cookie: string) => {
      const pair = cookie.split("; ").find((entry) => /^(__Host-)?jwt:[^=]+\.claims=/.test(entry));
      return pair ? decodeJwtPayload<Claims>(decodeURIComponent(pair.slice(pair.indexOf("=") + 1))) : null;
    };
    const without = (cookie: string, name: RegExp) =>
      cookie
        .split("; ")
        .map((pair) => (name.test(pair) ? `${pair.slice(0, pair.indexOf("="))}=${crypto.randomUUID()}` : pair))
        .join("; ");
    const adminIdOf = async (cookie: string) => {
      const me = (await (await globalThis.fetch(adminUrl("me"), { headers: { cookie } })).json()) as {
        id?: string;
      } | null;
      return me?.id ?? null;
    };
    const refreshUser = (cookie: string) => post("refreshJwt", { refreshToken: null }, { cookie });
    const refreshAdmin = (cookie: string) => postAdmin("refreshAdminJwt", { refreshToken: null }, cookie);
    const signinBoth = async ({ hoursAgo = 0 } = {}) => {
      const { userId, credentials } = await signup();
      const userService = await liveUserService(await userSpec.getUserAgentWithPassword());
      const { adminService } = userService as unknown as { adminService: srv.AdminService };
      const adminLogin = { accountId: userSpec.testEmail(), password: sample.string({ length: 12 }) };
      const admin = await adminService.createAdmin({ accountId: adminLogin.accountId } as never);
      await adminService.setPassword(admin.id, adminLogin.password);
      if (hoursAgo) setSystemTime(dayjs().subtract(hoursAgo, "hour").toDate());
      try {
        const asAdmin = await postAdmin("signinAdmin", adminLogin, "");
        const asBoth = await post("signinWithPassword", credentials, { cookie: cookieOf(asAdmin) });
        const cookie = jarAfter(cookieOf(asAdmin), asBoth);
        expect(claimsIn(cookie)).toMatchObject({ self: { id: userId }, me: { id: admin.id } });
        return { userId, adminId: admin.id, cookie };
      } finally {
        if (hoursAgo) setSystemTime();
      }
    };
    const adminEnded = (cookie: string) => without(cookie, /^(__Host-)?adminRefreshToken:/);
    const userEnded = (cookie: string) => without(cookie, /^(__Host-)?userRefreshToken:/);
    const eachOption = async (run: (cookieOnly: boolean) => Promise<void>) => {
      await withCookieOnly(false, () => run(false));
      await withCookieOnly(true, () => run(true));
    };

    it("keeps the user signed in when the admin refresh comes after the user's, past the token's expiry", async () => {
      await eachOption(async (cookieOnly) => {
        const { userId, cookie } = await signinBoth({ hoursAgo: 2 });
        const afterUser = jarAfter(adminEnded(cookie), await refreshUser(adminEnded(cookie)));
        expect(claimsIn(afterUser)?.me).toBeUndefined();

        const ended = await refreshAdmin(afterUser);
        expect(ended.ok).toBe(true);
        const body = (await ended.json()) as TokenBody;
        const survivor = jarAfter(afterUser, ended);
        expect(claimsIn(survivor)).toMatchObject({ self: { id: userId }, exp: claimsIn(afterUser)?.exp });
        expect(claimsIn(survivor)?.me).toBeUndefined();
        expect(survivor).not.toMatch(/adminRefreshToken:/);
        expect(survivor).toMatch(/userRefreshToken:/);
        expect(await selfIdOf(survivor)).toBe(userId);
        expect(await adminIdOf(survivor)).toBeNull();
        if (cookieOnly) expect(body.jwt).toBe("");
        else expect(decodeJwtPayload<Claims>(body.jwt ?? "")).toMatchObject({ self: { id: userId } });
        expect(body).not.toHaveProperty("refreshToken");
      });
    });

    it("signs the browser out of the admin session alone when the admin refresh comes first, past the token's expiry", async () => {
      await eachOption(async () => {
        const { userId, cookie } = await signinBoth({ hoursAgo: 2 });
        const ended = await refreshAdmin(adminEnded(cookie));
        expect(ended.ok).toBe(true);
        expect(((await ended.json()) as TokenBody).jwt).toBe("");
        const afterAdmin = jarAfter(adminEnded(cookie), ended);
        expect(claimsIn(afterAdmin)).toBeNull();
        expect(afterAdmin).not.toMatch(/adminRefreshToken:/);

        const survivor = jarAfter(afterAdmin, await refreshUser(afterAdmin));
        expect(claimsIn(survivor)?.me).toBeUndefined();
        expect(await selfIdOf(survivor)).toBe(userId);
        expect(await adminIdOf(survivor)).toBeNull();
      });
    });

    //? The two tests that try either order under either option make four pairs of sign-ins each, twenty bcrypt
    //? operations: most of a test's default limit on a machine that is not quiet.
    it("drops an ended admin identity from a token that has not expired, in either order, and extends nothing", async () => {
      await eachOption(async () => {
        for (const userFirst of [true, false]) {
          const { userId, adminId, cookie } = await signinBoth();
          const start = adminEnded(cookie);
          const before = userFirst ? jarAfter(start, await refreshUser(start)) : start;
          expect(claimsIn(before)).toMatchObject({ self: { id: userId }, me: { id: adminId } });

          const ended = await refreshAdmin(before);
          expect(ended.ok).toBe(true);
          const afterAdmin = jarAfter(before, ended);
          expect(claimsIn(afterAdmin)).toMatchObject({ self: { id: userId }, exp: claimsIn(before)?.exp });
          expect(claimsIn(afterAdmin)?.me).toBeUndefined();
          expect(afterAdmin).not.toMatch(/adminRefreshToken:/);

          const survivor = userFirst ? afterAdmin : jarAfter(afterAdmin, await refreshUser(afterAdmin));
          expect(claimsIn(survivor)?.me).toBeUndefined();
          expect(await selfIdOf(survivor)).toBe(userId);
          expect(await adminIdOf(survivor)).toBeNull();
        }
      });
    }, 20_000);

    it("ends the whole session when the admin session ended and the user in the token can no longer sign in", async () => {
      const { userId, cookie } = await signinBoth();
      const userService = await liveUserService(await userSpec.getUserAgentWithPassword());
      await userService.restrictUser(userId, "test", dayjs().add(1, "day"));
      const ended = await refreshAdmin(adminEnded(cookie));
      expect(ended.ok).toBe(true);
      expect(((await ended.json()) as TokenBody).jwt).toBe("");
      expect(claimsIn(jarAfter(adminEnded(cookie), ended))).toBeNull();
    });

    it("leaves the admin signed in when the user's refresh is refused, in either order, past the token's expiry", async () => {
      await eachOption(async () => {
        for (const userFirst of [true, false]) {
          const { adminId, cookie } = await signinBoth({ hoursAgo: 2 });
          const start = userEnded(cookie);
          const afterAdmin = userFirst ? start : jarAfter(start, await refreshAdmin(start));

          const refused = await refreshUser(afterAdmin);
          expect(refused.ok).toBe(false);
          expect(refused.headers.getSetCookie()).toEqual([]);

          const survivor = userFirst ? jarAfter(afterAdmin, await refreshAdmin(afterAdmin)) : afterAdmin;
          expect(claimsIn(survivor)).toMatchObject({ me: { id: adminId } });
          expect(claimsIn(survivor)?.self).toBeUndefined();
          expect(await adminIdOf(survivor)).toBe(adminId);
          expect(await selfIdOf(survivor)).toBeNull();
        }
      });
    }, 20_000);
  });

  it("renews an expired session for a page load from its refresh cookie, and leaves a live one alone", async () => {
    const { SessionRenewal } = await import("@libs/shared/srvkit");
    const pageLoad = (cookie: string, headers: Record<string, string> = {}) =>
      new Request(`http://localhost:${process.env.PORT}/`, { headers: { ...headers, cookie } });
    const pairsOf = (setCookies: string[]) =>
      setCookies
        .filter((entry) => !entry.includes("Max-Age=0"))
        .map((entry) => entry.split(";")[0])
        .join("; ");
    const { userId, credentials } = await signup();
    expect(
      await SessionRenewal.setCookiesFor(pageLoad(cookieOf(await post("signinWithPassword", credentials)))),
    ).toBeNull();

    setSystemTime(dayjs().subtract(2, "hour").toDate());
    let signedIn: Response;
    try {
      signedIn = await post("signinWithPassword", credentials);
    } finally {
      setSystemTime();
    }
    expect(await selfIdOf(cookieOf(signedIn))).toBeNull();
    const renewed = (await SessionRenewal.setCookiesFor(pageLoad(cookieOf(signedIn)))) ?? [];
    expect(renewed.some((entry) => /^(__Host-)?jwt:[^=.]+=/.test(entry) && entry.includes("HttpOnly"))).toBe(true);
    expect(renewed.some((entry) => /^(__Host-)?userRefreshToken:/.test(entry) && entry.includes("HttpOnly"))).toBe(
      true,
    );
    expect(pairsOf(renewed)).not.toBe(cookieOf(signedIn));
    expect(await selfIdOf(pairsOf(renewed))).toBe(userId);

    const again = await SessionRenewal.setCookiesFor(
      pageLoad(cookieOf(signedIn), { ...asking, origin: "app://localhost" }),
    );
    expect(await selfIdOf(pairsOf(again ?? []))).toBe(userId);
    expect(await selfIdOf(pairsOf(renewed))).toBe(userId);
    for (const setCookies of [renewed, again ?? []]) {
      const claims = setCookies.find((entry) => /^(__Host-)?jwt:[^=]+\.claims=/.test(entry)) ?? "";
      const [pair = ""] = claims.split(";");
      const { exp, iat } = decodeJwtPayload<{ exp: number; iat: number }>(
        decodeURIComponent(pair.slice(pair.indexOf("=") + 1)),
      );
      expect(lifetimeOf({ exp, iat })).toBe(60 * 60);
    }
  });
});
