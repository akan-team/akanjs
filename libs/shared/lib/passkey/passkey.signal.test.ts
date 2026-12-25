import { afterEach, beforeAll, describe, expect, it, setSystemTime, spyOn } from "bun:test";
import * as adminSpec from "@libs/shared/lib/admin/admin.signal.spec";
import * as userSpec from "@libs/shared/lib/user/user.signal.spec";
import { PasskeyVerifier, type SecuritySignal, setSecuritySignalHook } from "@libs/shared/srvkit";
import { dayjs } from "akanjs/base";
import { configureSignalTest, getLiveService, getOrSetupSignalTestFetch, until } from "akanjs/test";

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

describe("Passkey Signal", () => {
  let fetch: typeof sharedFetch;
  let adminAgent: adminSpec.AdminAgent;
  let member: passkeySpec.Member;
  const signals: SecuritySignal[] = [];
  const service = () => getLiveService<srv.PasskeyService>("passkey");
  const kindsOf = (passkeyId: string) =>
    signals.filter((signal) => "passkeyId" in signal && signal.passkeyId === passkeyId).map(({ kind }) => kind);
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
      await owner.fetch.removePasskey(phone.passkey.id);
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
      const old = await startSignin();
      setSystemTime(dayjs().add(11, "minute").toDate());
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
      const prompt = await owner.fetch.startPasskey(null);
      const answer = new SoftPasskey().create(prompt);
      await expect(other.fetch.addPasskey(prompt.ticket ?? "", answer)).rejects.toThrow(attemptEnded);
      await expect(owner.fetch.addPasskey(prompt.ticket ?? "", answer)).rejects.toThrow(attemptEnded);
      const signin = await startSignin();
      const [adding, soft] = [await owner.fetch.startPasskey(null), new SoftPasskey()];
      const crossed = soft.create(adding, { challenge: signin.options.challenge });
      await expect(owner.fetch.addPasskey(signin.ticket, crossed)).rejects.toThrow(attemptEnded);
      await expect(fetch.signinWithPasskey(adding.ticket ?? "", soft.get(signin))).rejects.toThrow(attemptEnded);
    });

    it("asks an older session for the password, and counts the wrong ones", async () => {
      const owner = await getMember();
      setSystemTime(dayjs().add(11, "minute").toDate());
      const asked = await owner.fetch.startPasskey(null);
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
      expect((await phoneFetch.startPasskey(null)).ticket).toBeTruthy();
      setSystemTime(dayjs().add(11, "minute").toDate());
      expect((await phoneFetch.startPasskey(null)).asks).toBe("signin");
    });

    it("refuses an administrator signed in as the member", async () => {
      const { jwt } = await adminAgent.fetch.getAccessTokenByAdmin(member.id);
      const visiting = fetch.clone({ jwt }) as typeof sharedFetch;
      await expect(visiting.startPasskey(null)).rejects.toThrow("passkey.error.notOwnSession");
    });

    it("refuses an account with no other way in", async () => {
      const owner = await getMember();
      const wayIn = spyOn(service().userService.userModel, "signupCandidateOf");
      wayIn.mockResolvedValue({ accountId: null, phone: null, ssoType: null });
      await expect(owner.fetch.startPasskey(null)).rejects.toThrow("passkey.error.noOtherWayIn");
      wayIn.mockRestore();
    });

    it("refuses a credential any account ever added, and an eleventh passkey", async () => {
      const [owner, other] = [await getMember(), await getMember()];
      const { soft, passkey } = await addPasskey(owner);
      await expect(addPasskey(other, new SoftPasskey(soft.credentialId))).rejects.toThrow("passkey.error.alreadyAdded");
      await owner.fetch.removePasskey(passkey.id);
      await expect(addPasskey(other, new SoftPasskey(soft.credentialId))).rejects.toThrow("passkey.error.alreadyAdded");
      for (let idx = 0; idx < 10; idx++) await addPasskey(owner);
      await expect(owner.fetch.startPasskey(null)).rejects.toThrow("passkey.error.tooManyPasskeys");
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
      await expect(stranger.fetch.passkey(passkey.id)).rejects.toThrow();
      await expect(stranger.fetch.passkeyListInUser(owner.id)).rejects.toThrow();
      await expect(fetch.removePasskey(passkey.id)).rejects.toThrow();
    });

    it("shows an administrator a member's passkeys to remove, and nothing more", async () => {
      const owner = await getMember();
      const { soft, passkey } = await addPasskey(owner);
      const seen = await adminAgent.fetch.passkeyListInUser(owner.id);
      expect(seen.map(({ id }) => id)).toEqual([passkey.id]);
      expect((await adminAgent.fetch.passkey(passkey.id)).publicKey ?? null).toBeNull();
      await expect(adminAgent.fetch.updatePasskey(passkey.id, { name: "Mine now" })).rejects.toThrow();
      await expect(adminAgent.fetch.startPasskey(null)).rejects.toThrow();
      await adminAgent.fetch.removePasskey(passkey.id);
      await expect(signinWith(soft)).rejects.toThrow(notAccepted);
      await until(() => kindsOf(passkey.id).includes("passkeyRemoved"));
    });

    it("leaves a member who lost the only passkey the password and the reset", async () => {
      const owner = await getMember();
      const { soft, passkey } = await addPasskey(owner);
      const { fetch: signedIn } = await signinMember(owner.accountId);
      await signedIn.removePasskey(passkey.id);
      await expect(signinWith(soft)).rejects.toThrow(notAccepted);
      await fetch.requestEmailCodeForResetPassword(owner.accountId);
      const signToken = await fetch.verifyEmailCodeForResetPassword(owner.accountId, userSpec.testEmailCode);
      await fetch.resetPasswordWithSignToken(owner.accountId, passkeySpec.memberPassword, signToken);
      expect((await (await signinMember(owner.accountId)).fetch.getSelf())?.id).toBe(owner.id);
    });

    it("mails the owner what was added, removed and left standing by a new password", async () => {
      const owner = await getMember();
      const mail = spyOn(service().emailApi, "sendMail");
      const sent = () => mail.mock.calls.map(([{ to, subject, text }]) => ({ to, subject, text }));
      const { soft, passkey } = await addPasskey(owner);
      await until(() => sent().length === 1);
      expect(sent()[0]).toMatchObject({ to: owner.accountId, subject: expect.stringContaining("was added") });
      await fetch.requestEmailCodeForResetPassword(owner.accountId);
      const signToken = await fetch.verifyEmailCodeForResetPassword(owner.accountId, userSpec.testEmailCode);
      await fetch.resetPasswordWithSignToken(owner.accountId, passkeySpec.memberPassword, signToken);
      const kept = await until(() => sent().find(({ subject }) => subject?.includes("still sign in")));
      expect(kept).toMatchObject({ to: owner.accountId, text: expect.stringContaining(passkey.name) });
      const { fetch: signedIn } = await signinWith(soft);
      await signedIn.removePasskey(passkey.id);
      await until(() => sent().find(({ subject }) => subject?.includes("was removed")));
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
    await expect(owner.fetch.startPasskey(null)).rejects.toThrow("passkey.error.passkeyOff");
  });
});

const passkeyKeyOf = (stored: { publicKey: string }[]) => stored.at(-1)?.publicKey ?? "no key was stored";
