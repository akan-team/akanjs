import { afterEach, beforeAll, describe, expect, it, setSystemTime, spyOn } from "bun:test";
import * as adminSpec from "@libs/shared/lib/admin/admin.signal.spec";
import * as userSpec from "@libs/shared/lib/user/user.signal.spec";
import { PasskeyVerifier, type SecuritySignal, setSecuritySignalHook } from "@libs/shared/srvkit";
import { dayjs } from "akanjs/base";
import { configureSignalTest, getLiveService, getOrSetupSignalTestFetch, runInternal, until } from "akanjs/test";

import type * as option from "../option";
import type * as srv from "../srv";
import type { fetch as sharedFetch } from "../useServer";
import * as passkeySpec from "./passkey.signal.spec";

const passkeyOption = { rpId: "localhost", name: "Shared" };

configureSignalTest({
  holdJobs: true,
  env: {
    mailer: { address: "smtp.invalid", auth: { user: "sender@smtp.invalid", pass: "" } },
    security: { verifies: [], sso: {}, passkey: passkeyOption },
  } satisfies option.ModulesOptions,
});

const { SoftPasskey, addPasskey, getMember, signinMember, signinWith } = passkeySpec;
const notAccepted = "passkey.error.notAccepted";
const attemptEnded = "passkey.error.attemptEnded";
const notOwnSession = "passkey.error.notOwnSession";

describe("Passkey Signal", () => {
  let fetch: typeof sharedFetch;
  let adminAgent: adminSpec.AdminAgent;
  let member: passkeySpec.Member;
  const signals: SecuritySignal[] = [];
  const service = () => getLiveService<srv.PasskeyService>("passkey");
  const kindsOf = (passkeyId: string) =>
    signals.filter((signal) => "passkeyId" in signal && signal.passkeyId === passkeyId).map(({ kind }) => kind);
  const spyMail = () => {
    const mail = spyOn(service().emailApi, "sendMail").mockImplementation(async () => true);
    const sent = () =>
      mail.mock.calls.map(([{ to, subject = "", text = "" }]) => ({ to, subject, text: String(text) }));
    //? No answer waits for the mail about an added passkey, so on a slower database it arrives after the count began.
    const sentLater = () => sent().filter(({ subject }) => !subject.includes("was added"));
    return { mail, sent, sentLater };
  };
  const visitAs = async (userId: string) => {
    const { jwt } = await adminAgent.fetch.getAccessTokenByAdmin(userId);
    return fetch.clone({ jwt }) as typeof sharedFetch;
  };
  const resetByCode = async (accountId: string) => {
    await fetch.requestEmailCodeForResetPassword(accountId);
    const signToken = await fetch.verifyEmailCodeForResetPassword(accountId, userSpec.testEmailCode);
    await fetch.resetPasswordWithSignToken(accountId, passkeySpec.memberPassword, signToken);
  };
  const newPassword = "another good password";
  const waysToNewPassword = {
    "the code by mail": async ({ accountId }) => await resetByCode(accountId),
    "the password by mail": async ({ accountId }) => {
      const reset = spyOn(service().emailApi, "sendPasswordResetMail").mockImplementation(async () => true);
      await fetch.resetPassword(accountId);
      const password = await until(() => reset.mock.calls.at(-1)?.[1]);
      reset.mockRestore();
      await until(async () => await fetch.signinWithPassword(accountId, password).catch(() => null));
    },
    "the password before": async ({ fetch: own }) => await own.changePassword(newPassword, passkeySpec.memberPassword),
    "the code by text": async ({ id, fetch: own }) => {
      const signToken = await service().userService.userModel.signChallenge.setSignToken(id, "password");
      await own.setPasswordWithSignToken(newPassword, signToken);
    },
    "an administrator": async ({ id }) => await adminAgent.fetch.setPasswordByAdmin(id, newPassword),
  } satisfies Record<string, (owner: passkeySpec.Member) => Promise<unknown>>;
  const startSignin = async () => {
    const prompt = await fetch.startPasskeySignin();
    if (!prompt) throw new Error("passkeys are off");
    return { ticket: prompt.ticket ?? "", options: prompt.options as { challenge: string } };
  };

  beforeAll(async () => {
    fetch = await getOrSetupSignalTestFetch<typeof sharedFetch>();
    adminAgent = await adminSpec.getAdminAgentWithInitialize();
    member = await getMember();
    setSecuritySignalHook({ onSignal: (signal) => void signals.push(signal) });
  });
  afterEach(() => {
    setSystemTime();
    PasskeyVerifier.configure(passkeyOption);
  });

  describe("signing in", () => {
    it("signs in the member the passkey belongs to, on a session like any other", async () => {
      const { soft, passkey } = await addPasskey(member);
      const { accessToken, fetch: signedIn } = await signinWith(soft);
      expect((await signedIn.getSelf())?.id).toBe(member.id);
      expect(accessToken.refreshToken).toBeTruthy();
      expect((await member.fetch.passkey(passkey.id)).lastUsedAt).toBeTruthy();
      expect(kindsOf(passkey.id)).toEqual(["passkeyAdded"]);
    });

    it("takes a second passkey beside the first, and refuses the one that was removed", async () => {
      const owner = await getMember();
      const phone = await addPasskey(owner);
      const laptop = await addPasskey(owner);
      await owner.fetch.removePasskeyOfSelf(phone.passkey.id, null);
      await expect(signinWith(phone.soft)).rejects.toThrow(notAccepted);
      expect((await (await signinWith(laptop.soft)).fetch.getSelf())?.id).toBe(owner.id);
    });

    it("refuses an answer made on another site", async () => {
      const { soft } = await addPasskey(member);
      await expect(signinWith(soft, { origin: "https://evil.example" })).rejects.toThrow(notAccepted);
      await expect(signinWith(soft, { origin: "http://localhost.evil.example" })).rejects.toThrow(notAccepted);
      await expect(signinWith(soft, { origin: "app://localhost" })).rejects.toThrow(notAccepted);
      await expect(signinWith(soft, { crossOrigin: true })).rejects.toThrow(notAccepted);
    });

    it("refuses an answer made for another domain", async () => {
      const { soft } = await addPasskey(member);
      await expect(signinWith(soft, { rpId: "evil.example" })).rejects.toThrow(notAccepted);
    });

    it("refuses an answer to another challenge than the ticket's", async () => {
      const { soft } = await addPasskey(member);
      const [mine, other] = [await startSignin(), await startSignin()];
      await expect(fetch.signinWithPasskey(mine.ticket, soft.get(other))).rejects.toThrow(notAccepted);
    });

    it("takes a ticket once, whatever came of it, and only while it is young", async () => {
      const { soft } = await addPasskey(member);
      const used = await startSignin();
      await fetch.signinWithPasskey(used.ticket, soft.get(used));
      await expect(fetch.signinWithPasskey(used.ticket, soft.get(used))).rejects.toThrow(attemptEnded);
      const failed = await startSignin();
      const wrong = soft.get(failed, { origin: "https://evil.example" });
      await expect(fetch.signinWithPasskey(failed.ticket, wrong)).rejects.toThrow(notAccepted);
      await expect(fetch.signinWithPasskey(failed.ticket, soft.get(failed))).rejects.toThrow(attemptEnded);
      //? Redis ends a ticket by its own clock, which no test can move on: the ticket is made eleven minutes ago instead.
      setSystemTime(dayjs().subtract(11, "minute").toDate());
      const old = await startSignin();
      setSystemTime();
      await expect(fetch.signinWithPasskey(old.ticket, soft.get(old))).rejects.toThrow(attemptEnded);
    });

    it("refuses a device that did not check who holds it", async () => {
      const { soft } = await addPasskey(member);
      await expect(signinWith(soft, { isVerified: false })).rejects.toThrow(notAccepted);
    });

    it("refuses a signature of another key, and a user handle that names someone else or no one", async () => {
      const { soft } = await addPasskey(member);
      await expect(signinWith(soft, { userId: adminAgent.admin.id })).rejects.toThrow(notAccepted);
      await expect(signinWith(soft, { userId: null })).rejects.toThrow(notAccepted);
      soft.changeKey();
      await expect(signinWith(soft)).rejects.toThrow(notAccepted);
    });

    it("refuses a count that did not grow, reports it, and takes the next higher one", async () => {
      const { soft, passkey } = await addPasskey(member);
      soft.counter = 5;
      await signinWith(soft);
      await expect(signinWith(soft)).rejects.toThrow(notAccepted);
      soft.counter = 0;
      await expect(signinWith(soft)).rejects.toThrow(notAccepted);
      await until(() => kindsOf(passkey.id).filter((kind) => kind === "passkeyCounter").length === 2);
      soft.counter = 6;
      await signinWith(soft);
    });

    it("lets one of two answers sent together with the same count in", async () => {
      const { soft } = await addPasskey(member);
      soft.counter = 9;
      const prompts = [await startSignin(), await startSignin()];
      const answers = await Promise.allSettled(
        prompts.map(async (prompt) => await fetch.signinWithPasskey(prompt.ticket, soft.get(prompt))),
      );
      expect(answers.map(({ status }) => status).toSorted()).toEqual(["fulfilled", "rejected"]);
    });

    it("refuses a restricted member and one who left", async () => {
      const owner = await getMember();
      const { soft } = await addPasskey(owner);
      await adminAgent.fetch.restrictUser(owner.id, "spam", dayjs().add(1, "day"));
      await expect(signinWith(soft)).rejects.toThrow("user.error.userRestricted");
      await adminAgent.fetch.releaseUser(owner.id);
      const back = await signinWith(soft);
      const mail = spyOn(service().emailApi, "sendMail");
      await back.fetch.leaveSelf(null);
      await expect(signinWith(soft)).rejects.toThrow(notAccepted);
      expect(mail).not.toHaveBeenCalled();
      mail.mockRestore();
    });

    const waysOut = {
      "by themselves": async ({ fetch: own }) => await own.leaveAndSignoutSelf(null, null),
      "by an administrator": async ({ id }) => await adminAgent.fetch.removeUser(id),
    } satisfies Record<string, (owner: passkeySpec.Member) => Promise<unknown>>;
    for (const [byWhom, remove] of Object.entries(waysOut))
      it(`closes with the password at the moment a member is removed ${byWhom}`, async () => {
        const owner = await getMember();
        const { soft, passkey } = await addPasskey(owner);
        const { fetch: signedIn } = await signinWith(soft);
        const begun = await startSignin();
        await remove(owner);
        await expect(signinMember(owner.accountId)).rejects.toThrow("user.error.invalidCredentials");
        await expect(signinWith(soft)).rejects.toThrow(notAccepted);
        await expect(fetch.signinWithPasskey(begun.ticket, soft.get(begun))).rejects.toThrow(notAccepted);
        expect(await signedIn.getSelf()).toBeNull();
        const { Passkey } = service().passkeyModel;
        expect((await Passkey.findById(passkey.id, { user: true }, { withRemoved: true }))?.removedAt).toBeTruthy();
      });

    describe("with `leave.purgeAfterDays`", () => {
      const setPurgeAfterDays = (purgeAfterDays: number | null) => {
        service().userService.leavePolicy.purgeAfterDays = purgeAfterDays;
      };
      const rowNumOf = async ({ id }: passkeySpec.Member) =>
        await service().passkeyModel.Passkey.count({ user: id }, { withRemoved: true });
      const getMemberWhoRemovedOne = async () => {
        const owner = await getMember();
        const { passkey } = await addPasskey(owner);
        await owner.fetch.removePasskeyOfSelf(passkey.id, null);
        return { owner, soft: (await addPasskey(owner)).soft };
      };
      afterEach(() => {
        setPurgeAfterDays(null);
      });

      it("deletes the passkeys of whoever was removed, those removed earlier too, and nobody else's", async () => {
        const [left, removed, stayed] = [
          await getMemberWhoRemovedOne(),
          await getMemberWhoRemovedOne(),
          await getMemberWhoRemovedOne(),
        ];
        await waysOut["by themselves"](left.owner);
        await waysOut["by an administrator"](removed.owner);
        const rowNums = async () => await Promise.all([left, removed, stayed].map(({ owner }) => rowNumOf(owner)));
        await runInternal("user", "purgeDepartures");
        expect(await rowNums()).toEqual([2, 2, 2]);

        setPurgeAfterDays(30);
        await runInternal("user", "purgeDepartures");
        expect(await rowNums()).toEqual([0, 0, 2]);
        await expect(signinWith(left.soft)).rejects.toThrow(notAccepted);
        expect((await (await signinWith(stayed.soft)).fetch.getSelf())?.id).toBe(stayed.owner.id);
        const newcomer = await getMember();
        await addPasskey(newcomer, left.soft);
        expect((await (await signinWith(left.soft)).fetch.getSelf())?.id).toBe(newcomer.id);
      });

      it("tries again in the next run what the database refused", async () => {
        const { owner } = await getMemberWhoRemovedOne();
        await waysOut["by themselves"](owner);
        setPurgeAfterDays(30);
        const purge = spyOn(service(), "purgeOfUser").mockRejectedValue(new Error("the statement timed out"));
        try {
          await runInternal("user", "purgeDepartures");
          expect(purge).toHaveBeenCalledWith(owner.id);
        } finally {
          purge.mockRestore();
        }
        expect(await rowNumOf(owner)).toBe(2);
        await runInternal("user", "purgeDepartures");
        expect(await rowNumOf(owner)).toBe(0);
      });
    });

    it("answers for a member an older server removed as for any other passkey it does not take", async () => {
      const owner = await getMember();
      const { soft } = await addPasskey(owner);
      await service().userService.userModel.User.updateOne({ id: owner.id }, { removedAt: dayjs() } as never);
      await expect(signinWith(soft)).rejects.toThrow(notAccepted);
    });

    it("refuses what is no answer at all without telling why", async () => {
      for (const answer of [{}, { id: 1 }, { id: "x", response: { clientDataJSON: "e30" } }, "x"]) {
        const { ticket } = await startSignin();
        await expect(fetch.signinWithPasskey(ticket, answer)).rejects.toThrow(notAccepted);
      }
    });
  });

  describe("adding", () => {
    it("names the passkey after the browser, and keeps its key from every reader", async () => {
      const { passkey } = await addPasskey(member);
      expect(passkey.name).toBeTruthy();
      expect(passkey.user).toBe(member.id);
      const shown = JSON.stringify(await member.fetch.passkey(passkey.id));
      expect(shown).not.toContain(passkeyKeyOf(await service().passkeyModel.listStored(member.id)));
      expect(passkey.publicKey ?? null).toBeNull();
      expect(passkey.credentialId ?? null).toBeNull();
    });

    it("refuses an answer from another site, domain or challenge, or without a check of the holder", async () => {
      const owner = await getMember();
      for (const wrong of [
        { origin: "https://evil.example" },
        { rpId: "evil.example" },
        { challenge: "AAAA" },
        { isVerified: false },
        { type: "webauthn.get" },
      ])
        await expect(addPasskey(owner, new SoftPasskey(), wrong)).rejects.toThrow(notAccepted);
      expect(await owner.fetch.passkeyListInSelf()).toHaveLength(0);
    });

    it("takes a ticket from the member who started, and not one of a sign-in", async () => {
      const [owner, other] = [await getMember(), await getMember()];
      const prompt = await owner.fetch.getPasskeyPrompt();
      const answer = new SoftPasskey().create(prompt);
      await expect(other.fetch.addPasskey(prompt.ticket ?? "", answer)).rejects.toThrow(attemptEnded);
      await expect(owner.fetch.addPasskey(prompt.ticket ?? "", answer)).rejects.toThrow(attemptEnded);
      const signin = await startSignin();
      const [adding, soft] = [await owner.fetch.getPasskeyPrompt(), new SoftPasskey()];
      const crossed = soft.create(adding, { challenge: signin.options.challenge });
      await expect(owner.fetch.addPasskey(signin.ticket, crossed)).rejects.toThrow(attemptEnded);
      await expect(fetch.signinWithPasskey(adding.ticket ?? "", soft.get(signin))).rejects.toThrow(attemptEnded);
    });

    it("asks an older session for the password, and counts the wrong ones", async () => {
      const owner = await getMember();
      setSystemTime(dayjs().add(11, "minute").toDate());
      const asked = await owner.fetch.getPasskeyPrompt();
      expect([asked.asks, asked.ticket ?? null, asked.options ?? null]).toEqual(["password", null, null]);
      await expect(owner.fetch.startPasskey("wrong password")).rejects.toThrow("user.error.wrongPassword");
      const prompt = await owner.fetch.startPasskey(passkeySpec.memberPassword);
      expect(prompt.ticket).toBeTruthy();
      for (let idx = 0; idx < 10; idx++) await owner.fetch.startPasskey("wrong password").catch(() => undefined);
      await expect(owner.fetch.startPasskey(passkeySpec.memberPassword)).rejects.toThrow(
        "user.error.tooManySigninAttempts",
      );
    });

    it("asks an older session without a password to sign in again", async () => {
      const { fetch: phoneFetch } = await userSpec.getUserAgentWithPhone(5);
      expect((await phoneFetch.getPasskeyPrompt()).ticket).toBeTruthy();
      setSystemTime(dayjs().add(11, "minute").toDate());
      expect((await phoneFetch.getPasskeyPrompt()).asks).toBe("signin");
    });

    it("takes a ticket from the session that started, not from an older one of the member or an administrator's", async () => {
      const owner = await getMember();
      setSystemTime(dayjs().add(11, "minute").toDate());
      expect((await owner.fetch.getPasskeyPrompt()).asks).toBe("password");
      const { fetch: fresh } = await signinMember(owner.accountId);
      const forOlder = await fresh.getPasskeyPrompt();
      await expect(owner.fetch.addPasskey(forOlder.ticket ?? "", new SoftPasskey().create(forOlder))).rejects.toThrow(
        attemptEnded,
      );
      const [visiting, forVisit] = [await visitAs(owner.id), await fresh.getPasskeyPrompt()];
      await expect(visiting.addPasskey(forVisit.ticket ?? "", new SoftPasskey().create(forVisit))).rejects.toThrow(
        notOwnSession,
      );
      expect(await owner.fetch.passkeyListInSelf()).toHaveLength(0);
      await addPasskey({ fetch: fresh });
    });

    it("refuses an administrator signed in as the member", async () => {
      await expect((await visitAs(member.id)).getPasskeyPrompt()).rejects.toThrow(notOwnSession);
    });

    it("refuses an account with no other way in", async () => {
      const owner = await getMember();
      const wayIn = spyOn(service().userService.userModel, "signupCandidateOf");
      wayIn.mockResolvedValue({ accountId: null, phone: null, ssoType: null });
      await expect(owner.fetch.getPasskeyPrompt()).rejects.toThrow("passkey.error.noOtherWayIn");
      wayIn.mockRestore();
    });

    it("refuses a credential any account ever added, and an eleventh passkey", async () => {
      const [owner, other] = [await getMember(), await getMember()];
      const { soft, passkey } = await addPasskey(owner);
      await expect(addPasskey(other, new SoftPasskey(soft.credentialId))).rejects.toThrow("passkey.error.alreadyAdded");
      await owner.fetch.removePasskeyOfSelf(passkey.id, null);
      await expect(addPasskey(other, new SoftPasskey(soft.credentialId))).rejects.toThrow("passkey.error.alreadyAdded");
      for (let idx = 0; idx < 10; idx++) await addPasskey(owner);
      await expect(owner.fetch.getPasskeyPrompt()).rejects.toThrow("passkey.error.tooManyPasskeys");
    });
  });

  describe("keeping and losing", () => {
    it("lets its owner rename it, and nobody else touch it", async () => {
      const [owner, stranger] = [await getMember(), await getMember()];
      const { passkey } = await addPasskey(owner);
      expect((await owner.fetch.updatePasskey(passkey.id, { name: "  My\nlaptop " })).name).toBe("My laptop");
      await expect(owner.fetch.updatePasskey(passkey.id, { name: "  " })).rejects.toThrow();
      await expect(stranger.fetch.updatePasskey(passkey.id, { name: "Mine now" })).rejects.toThrow();
      await expect(stranger.fetch.removePasskey(passkey.id)).rejects.toThrow();
      await expect(stranger.fetch.removePasskeyOfSelf(passkey.id, null)).rejects.toThrow();
      await expect(stranger.fetch.passkey(passkey.id)).rejects.toThrow();
      await expect(stranger.fetch.passkeyListInUser(owner.id)).rejects.toThrow();
      await expect(fetch.removePasskey(passkey.id)).rejects.toThrow();
      await expect(fetch.removePasskeyOfSelf(passkey.id, null)).rejects.toThrow();
      expect(await owner.fetch.passkeyListInSelf()).toHaveLength(1);
    });

    it("refuses to rename or remove in a session an administrator opened as the member", async () => {
      const owner = await getMember();
      const { passkey } = await addPasskey(owner);
      const visiting = await visitAs(owner.id);
      await expect(visiting.updatePasskey(passkey.id, { name: "Visit" })).rejects.toThrow();
      await expect(visiting.removePasskey(passkey.id)).rejects.toThrow();
      await expect(visiting.removePasskeyOfSelf(passkey.id, null)).rejects.toThrow();
      expect((await owner.fetch.passkeyListInSelf()).map(({ name }) => name)).toEqual([passkey.name]);
    });

    it("asks an older session for the password before it removes one", async () => {
      const owner = await getMember();
      const { soft, passkey } = await addPasskey(owner);
      await expect(owner.fetch.removePasskey(passkey.id)).rejects.toThrow();
      setSystemTime(dayjs().add(11, "minute").toDate());
      expect((await owner.fetch.removePasskeyOfSelf(passkey.id, null)).asks).toBe("password");
      await expect(owner.fetch.removePasskeyOfSelf(passkey.id, "wrong password")).rejects.toThrow(
        "user.error.wrongPassword",
      );
      await signinWith(soft);
      expect((await owner.fetch.removePasskeyOfSelf(passkey.id, passkeySpec.memberPassword)).asks ?? null).toBeNull();
      await expect(signinWith(soft)).rejects.toThrow(notAccepted);
    });

    it("shows an administrator a member's passkeys to remove, and nothing more", async () => {
      const owner = await getMember();
      const { soft, passkey } = await addPasskey(owner);
      const seen = await adminAgent.fetch.passkeyListInUser(owner.id);
      expect(seen.map(({ id }) => id)).toEqual([passkey.id]);
      expect((await adminAgent.fetch.passkey(passkey.id)).publicKey ?? null).toBeNull();
      await expect(adminAgent.fetch.updatePasskey(passkey.id, { name: "Mine now" })).rejects.toThrow();
      await expect(adminAgent.fetch.getPasskeyPrompt()).rejects.toThrow();
      await adminAgent.fetch.removePasskey(passkey.id);
      await expect(signinWith(soft)).rejects.toThrow(notAccepted);
      await until(() => kindsOf(passkey.id).includes("passkeyRemoved"));
    });

    it("leaves a member who lost the only passkey the password and the reset", async () => {
      const owner = await getMember();
      const { soft, passkey } = await addPasskey(owner);
      const { fetch: signedIn } = await signinMember(owner.accountId);
      await signedIn.removePasskeyOfSelf(passkey.id, null);
      await expect(signinWith(soft)).rejects.toThrow(notAccepted);
      await resetByCode(owner.accountId);
      expect((await (await signinMember(owner.accountId)).fetch.getSelf())?.id).toBe(owner.id);
    });

    it("mails the owner what was added and removed", async () => {
      const owner = await getMember();
      const { mail, sent } = spyMail();
      const { passkey } = await addPasskey(owner);
      await until(() => sent().length === 1);
      expect(sent()[0]).toMatchObject({ to: owner.accountId, subject: expect.stringContaining("was added") });
      await owner.fetch.removePasskeyOfSelf(passkey.id, null);
      await until(() => sent().length === 2);
      expect(sent()[1]).toMatchObject({ to: owner.accountId, subject: expect.stringContaining("was removed") });
      mail.mockRestore();
    });

    for (const [way, setPassword] of Object.entries(waysToNewPassword))
      it(`mails the owner which passkeys still sign in after a new password by ${way}`, async () => {
        const owner = await getMember();
        const { soft, passkey } = await addPasskey(owner);
        const { mail, sent } = spyMail();
        await setPassword(owner);
        const kept = await until(() => sent().find(({ subject }) => subject.includes("still sign in")));
        expect(kept).toMatchObject({ to: owner.accountId, subject: expect.stringContaining("was changed") });
        expect(kept.text).toContain(passkey.name);
        await signinWith(soft);
        mail.mockRestore();
      });
  });

  describe("an account that changes hands", () => {
    const newPhone = () =>
      `010-${String(crypto.getRandomValues(new Uint32Array(1))[0])
        .padStart(8, "0")
        .slice(-8)}`;

    it("loses its passkeys when an administrator moves it to another address, and the one before is told", async () => {
      const former = await getMember();
      const { soft, passkey } = await addPasskey(former);
      const { passkey: other } = await addPasskey(former);
      const { mail, sentLater } = spyMail();
      await adminAgent.fetch.setAccountIdByAdmin(former.id, userSpec.testEmail());
      await expect(signinWith(soft)).rejects.toThrow(notAccepted);
      expect(await adminAgent.fetch.passkeyListInUser(former.id)).toHaveLength(0);
      await until(() => sentLater().length === 1);
      expect(sentLater()[0]).toMatchObject({ to: former.accountId, subject: expect.stringContaining("were removed") });
      expect(sentLater()[0]?.text).toContain(passkey.name);
      await until(() => [passkey, other].every(({ id }) => kindsOf(id).includes("passkeyRemoved")));
      expect(sentLater()).toHaveLength(1);
      mail.mockRestore();
    });

    it("loses them with another phone number too, and not with a first one", async () => {
      const former = await getMember();
      const { soft } = await addPasskey(former);
      const phone = newPhone();
      await adminAgent.fetch.setPhoneByAdmin(former.id, phone);
      await signinWith(soft);
      await expect(adminAgent.fetch.setPhoneByAdmin(former.id, phone.replaceAll("-", ""))).rejects.toThrow(
        "user.error.phoneNumberUnchanged",
      );
      await signinWith(soft);
      await adminAgent.fetch.setPhoneByAdmin(former.id, newPhone());
      await expect(signinWith(soft)).rejects.toThrow(notAccepted);
    });

    it("keeps them when the move is refused, or only spells the address anew", async () => {
      const [owner, other] = [await getMember(), await getMember()];
      const { soft } = await addPasskey(owner);
      const { mail, sentLater } = spyMail();
      await expect(adminAgent.fetch.setAccountIdByAdmin(owner.id, other.accountId)).rejects.toThrow(
        "user.error.accountIdAlreadyExists",
      );
      await signinWith(soft);
      const accountId = owner.accountId.toUpperCase();
      await service().userService.userModel.User.updateOne({ id: owner.id }, { accountId });
      await adminAgent.fetch.setAccountIdByAdmin(owner.id, owner.accountId);
      await signinWith(soft);
      expect(sentLater()).toHaveLength(0);
      mail.mockRestore();
    });

    it("loses them to an id that only looks the same: another letter, or capitals in one that is no address", async () => {
      const kelvinSign = "\u212a";
      const name = userSpec.testEmail().replace("@signup.test", "");
      for (const [held, next] of [
        [`k${name}@signup.test`, `${kelvinSign}${name}@signup.test`],
        [`Kim-${name}`, `kim-${name}`],
      ] as const) {
        const former = await getMember();
        await adminAgent.fetch.setAccountIdByAdmin(former.id, held);
        const { soft } = await addPasskey(former);
        await adminAgent.fetch.setAccountIdByAdmin(former.id, next);
        await expect(signinWith(soft)).rejects.toThrow(notAccepted);
      }
    });

    const moves = {
      address: async (id: string, toAnotherPerson?: boolean) =>
        await adminAgent.fetch.setAccountIdByAdmin(id, userSpec.testEmail(), toAnotherPerson),
      "phone number": async (id: string, toAnotherPerson?: boolean) =>
        await adminAgent.fetch.setPhoneByAdmin(id, newPhone(), toAnotherPerson),
    };
    const getHolder = async () => {
      const holder = await getMember();
      await adminAgent.fetch.setPhoneByAdmin(holder.id, newPhone());
      const { soft } = await addPasskey(holder);
      const { fetch: phone } = await signinWith(soft);
      const device = { token: `token-${holder.id}`, provider: "fcm", platform: "web", deviceId: holder.id } as const;
      await phone.addNotiDeviceTokenOfSelf({ ...device, updatedAt: dayjs() });
      const { userService } = service();
      return {
        ...holder,
        soft,
        isSignedIn: async () =>
          await Promise.all([holder.fetch, phone].map(async (each) => (await each.getSelf())?.id === holder.id)),
        sessionNum: async () => (await userService.listSigninSessions(holder.id)).length,
        pushNum: async () => (await userService.userModel.getNotiInfo(holder.id))?.deviceTokens.length ?? 0,
      };
    };
    for (const [what, move] of Object.entries(moves)) {
      it(`leaves the member signed in when only the ${what} changes`, async () => {
        const holder = await getHolder();
        const { mail, sentLater } = spyMail();
        await move(holder.id);
        await expect(signinWith(holder.soft)).rejects.toThrow(notAccepted);
        expect(await holder.isSignedIn()).toEqual([true, true]);
        expect([await holder.sessionNum(), await holder.pushNum()]).toEqual([2, 1]);
        await until(() => sentLater().length === 1);
        expect(sentLater()[0]?.text).toContain("You can add them again");
        mail.mockRestore();
      });

      it(`signs the member out everywhere when a new ${what} gives the account to another person`, async () => {
        const holder = await getHolder();
        const { mail, sentLater } = spyMail();
        await move(holder.id, true);
        await expect(signinWith(holder.soft)).rejects.toThrow(notAccepted);
        expect(await holder.isSignedIn()).toEqual([false, false]);
        expect([await holder.sessionNum(), await holder.pushNum()]).toEqual([0, 0]);
        await until(() => sentLater().length === 1);
        expect(sentLater()[0]).toMatchObject({
          to: holder.accountId,
          text: expect.not.stringContaining("add them again"),
        });
        mail.mockRestore();
      });
    }

    it("takes the passkeys of an account given to another person with its first phone number too", async () => {
      const former = await getMember();
      const { soft } = await addPasskey(former);
      await moves["phone number"](former.id, true);
      await expect(signinWith(soft)).rejects.toThrow(notAccepted);
      expect(await former.fetch.getSelf()).toBeNull();
    });

    it("signs nobody out when the move to another person is refused", async () => {
      const [holder, other] = [await getHolder(), await getMember()];
      await expect(adminAgent.fetch.setAccountIdByAdmin(holder.id, other.accountId, true)).rejects.toThrow(
        "user.error.accountIdAlreadyExists",
      );
      expect(await holder.isSignedIn()).toEqual([true, true]);
      expect(await holder.pushNum()).toBe(1);
      await signinWith(holder.soft);
    });

    it("tells the new holder of what the former one added since, at the address the reset has proven", async () => {
      const former = await getMember();
      const spare = userSpec.testEmail();
      await former.fetch.requestEmailCodeInActiveUser(spare);
      await former.fetch.verifyEmailInActiveUser(spare, userSpec.testEmailCode);
      const next = userSpec.testEmail();
      await adminAgent.fetch.setAccountIdByAdmin(former.id, next);
      const { passkey } = await addPasskey(former);
      const { mail, sent } = spyMail();
      await resetByCode(next);
      const kept = await until(() => sent().find(({ subject }) => subject.includes("still sign in")));
      expect(kept).toMatchObject({ to: next, text: expect.stringContaining(passkey.name) });
      expect((await adminAgent.fetch.user(former.id)).verifies).toContain("email");
      const holder = await signinMember(next);
      await addPasskey(holder);
      await until(() => sent().find(({ to, subject }) => to === next && subject.includes("was added")));
      mail.mockRestore();
    });

    it("tells the address a mailed password went to, which nothing else has proven", async () => {
      const former = await getMember();
      const next = userSpec.testEmail();
      await adminAgent.fetch.setAccountIdByAdmin(former.id, next);
      await addPasskey(former);
      const { mail, sent } = spyMail();
      await waysToNewPassword["the password by mail"]({ ...former, accountId: next });
      expect(await until(() => sent().find(({ subject }) => subject.includes("still sign in")))).toMatchObject({
        to: next,
      });
      mail.mockRestore();
    });
  });

  it("is off without an rpId: no sign-in is offered and nothing is added or accepted", async () => {
    const owner = await getMember();
    const { soft } = await addPasskey(owner);
    const waiting = await startSignin();
    PasskeyVerifier.configure(undefined);
    expect(await fetch.startPasskeySignin()).toBeNull();
    await expect(fetch.signinWithPasskey(waiting.ticket, soft.get(waiting))).rejects.toThrow(
      "passkey.error.passkeyOff",
    );
    await expect(owner.fetch.getPasskeyPrompt()).rejects.toThrow("passkey.error.passkeyOff");
    const [{ mail, sentLater }, list] = [spyMail(), spyOn(service(), "listOfUser")];
    await resetByCode(owner.accountId);
    expect(list).not.toHaveBeenCalled();
    expect(sentLater()).toHaveLength(0);
    list.mockRestore();
    mail.mockRestore();
  });
});

const passkeyKeyOf = (stored: { publicKey: string }[]) => stored.at(-1)?.publicKey ?? "no key was stored";
