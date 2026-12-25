import { DeviceLabel } from "@libs/shared/common";
import {
  type AuthTokenMeta,
  emitSecuritySignal,
  PasskeyMail,
  type PasskeyMailText,
  PasskeyVerifier,
  type RefreshSession,
  SignChallenge,
  SigninClient,
} from "@libs/shared/srvkit";
import { EmailApi } from "@libs/util/srvkit";
import { dayjs } from "akanjs/base";
import { isEmail } from "akanjs/common";
import type { Account } from "akanjs/fetch";
import { serve } from "akanjs/service";

import * as cnst from "../cnst";
import * as db from "../db";
import { Err } from "../dict";
import type * as srv from "../srv";
import { PasskeyModel } from "./passkey.document";

export class PasskeyService extends serve(db.passkey, ({ use, service, plug }) => ({
  userService: service<srv.UserService>(),
  host: use<string>(),
  hosts: use<string[]>(),
  emailApi: plug(EmailApi),
})) {
  static readonly recentSigninMinutes = 10;
  private get userModel() {
    return this.userService.userModel;
  }
  override _preUpdate(_passkeyId: string, data: Partial<db.Passkey>) {
    return data.name === undefined ? data : { ...data, name: PasskeyService.nameOf(data.name) };
  }
  //? A member who leaves takes the passkeys along, and is told nothing about each.
  override async _postRemove(passkey: db.Passkey) {
    if (!(await this.userModel.User.findById(passkey.user))) return passkey;
    emitSecuritySignal({
      kind: "passkeyRemoved",
      subject: "user",
      subjectId: passkey.user,
      passkeyId: passkey.id,
    });
    await this.afterCommit(() => this.mailVerified(passkey.user, PasskeyMail.removed(passkey.name, this.host)));
    return passkey;
  }
  async isHeldBy(passkeyId: string, userId: string) {
    return !!(await this.passkeyModel.Passkey.exists({ id: passkeyId, user: userId }));
  }
  async isOwnSignin(userId: string, account: Account) {
    return !!(await this.findOwnSession(userId, account));
  }
  async startAdding(userId: string, account: Account, password: string | null = null, ip: string | null = null) {
    const session = await this.getOwnSession(userId, account);
    const { accountId, phone } = await this.getAddable(userId);
    const asks = await this.findMissingProof(userId, session, password, ip);
    if (asks) return new cnst.PasskeyPrompt().set({ asks });
    const { nickname } = await this.userService.getUser(userId);
    const options = await PasskeyVerifier.creationOptions({
      userId,
      userName: (accountId && isEmail(accountId) ? accountId : nickname) || phone || accountId || userId,
      displayName: nickname,
      passkeys: await this.passkeyModel.listStored(userId),
    });
    const { challenge } = options;
    const ticket = await this.passkeyModel.openAttempt({ act: "add", challenge, userId, sessionId: session.id });
    return new cnst.PasskeyPrompt().set({ ticket, options });
  }
  async add(userId: string, account: Account, ticket: string, answer: unknown) {
    const attempt = await this.passkeyModel.takeAttempt(ticket);
    const session = await this.getOwnSession(userId, account);
    if (attempt?.act !== "add" || attempt.userId !== userId || attempt.sessionId !== session.id)
      throw new Err("passkey.error.attemptEnded");
    await this.getAddable(userId);
    const { challenge } = attempt;
    const credential = await PasskeyVerifier.verifyCreation(answer, { challenge, hosts: this.hosts });
    if (!credential) throw new Err("passkey.error.notAccepted");
    if (await this.passkeyModel.wasEverAdded(credential.credentialId)) throw new Err("passkey.error.alreadyAdded");
    const { browser, os } = DeviceLabel.of(SigninClient.of(account).userAgent);
    const name = PasskeyService.nameOf([browser, os].filter(Boolean).join(", ") || "Passkey");
    const passkey = await this.createPasskey({ ...credential, name, user: userId });
    emitSecuritySignal({ kind: "passkeyAdded", subject: "user", subjectId: userId, passkeyId: passkey.id });
    await this.afterCommit(() => this.mailVerified(userId, PasskeyMail.added(passkey.name, this.host)));
    return passkey;
  }
  //? Security: a session left open could otherwise take every passkey away and lock its owner out of them.
  async removeOwn(
    userId: string,
    account: Account,
    passkeyId: string,
    password: string | null = null,
    ip: string | null = null,
  ) {
    const session = await this.getOwnSession(userId, account);
    if (!(await this.isHeldBy(passkeyId, userId))) throw new Err("passkey.error.notYours");
    const asks = await this.findMissingProof(userId, session, password, ip);
    if (asks) return new cnst.PasskeyPrompt().set({ asks });
    await this.removePasskey(passkeyId);
    return new cnst.PasskeyPrompt();
  }
  async startSignin() {
    if (!PasskeyVerifier.isOn) return null;
    const options = await PasskeyVerifier.signinOptions();
    const { challenge } = options;
    const ticket = await this.passkeyModel.openAttempt({ act: "signin", challenge, userId: null, sessionId: null });
    return new cnst.PasskeyPrompt().set({ ticket, options });
  }
  //? A removed passkey, a wrong answer and one made for another site all read the same to the caller.
  async signin(ticket: string, answer: unknown, account?: Account): Promise<db.util.AccessToken> {
    const attempt = await this.passkeyModel.takeAttempt(ticket);
    if (attempt?.act !== "signin") throw new Err("passkey.error.attemptEnded");
    if (!PasskeyVerifier.isOn) throw new Err("passkey.error.passkeyOff");
    const { challenge } = attempt;
    const stored = await this.passkeyModel.findStored(PasskeyVerifier.credentialIdOf(answer));
    const use = stored && (await PasskeyVerifier.verifySignin(answer, stored, { challenge, hosts: this.hosts }));
    const holder = use && (await this.userModel.User.findById(stored.user));
    if (!stored || !use || !holder) throw new Err("passkey.error.notAccepted");
    if (!(await this.passkeyModel.recordUse(stored.id, use.counter, use.backedUp))) {
      emitSecuritySignal({
        kind: "passkeyCounter",
        subject: "user",
        subjectId: stored.user,
        passkeyId: stored.id,
      });
      throw new Err("passkey.error.notAccepted");
    }
    const user = await this.userService._assertSignable(holder);
    return await this.userService._issueUserToken(user, account);
  }
  //? Whoever read the mailbox once may have left a passkey, so the owner is told which ones a new password did not end.
  mailKeptAfterNewPassword(userId: string, usedAddress: string | null = null) {
    if (!PasskeyVerifier.isOn) return;
    this.mail(userId, async () => {
      const names = (await this.listOfUser(userId)).map(({ name }) => name);
      if (!names.length) return null;
      const [verified = null] = await this.userService.listVerifiedEmails(userId);
      return { ...PasskeyMail.keptAfterNewPassword(names, this.host), to: [usedAddress, verified] };
    });
  }
  //? Security: the account may be another person's from here on, and whoever held it before could still sign in.
  async removeWithMove(userId: string, move: () => Promise<void>) {
    const [verified = null] = await this.userService.listVerifiedEmails(userId);
    const passkeys = await this.transaction(async () => {
      await move();
      const held = await this.listOfUser(userId);
      await this.removeOfUser(userId);
      return held;
    });
    if (!passkeys.length) return;
    for (const { id } of passkeys)
      emitSecuritySignal({ kind: "passkeyRemoved", subject: "user", subjectId: userId, passkeyId: id });
    const names = passkeys.map(({ name }) => name);
    this.mail(userId, async () => ({ ...PasskeyMail.removedByMove(names, this.host), to: [verified] }));
  }
  private static nameOf(name: string) {
    const oneLine = name.replace(/\s+/g, " ").trim().slice(0, 40).trim();
    if (!oneLine) throw new Err("passkey.error.nameEmpty");
    return oneLine;
  }
  //? Security: an administrator signed in as the member could otherwise leave a key behind that outlives the visit.
  private async findOwnSession(userId: string, account: Account<AuthTokenMeta>) {
    const sessionId = account.selfSid ?? account.sid;
    const session = (await this.userService.listSigninSessions(userId)).find(({ id }) => id === sessionId);
    return session?.kind === "signinAs" ? null : (session ?? null);
  }
  private async getOwnSession(userId: string, account: Account) {
    const session = await this.findOwnSession(userId, account);
    if (!session) throw new Err("passkey.error.notOwnSession");
    return session;
  }
  private async getAddable(userId: string) {
    if (!PasskeyVerifier.isOn) throw new Err("passkey.error.passkeyOff");
    const wayIn = await this.userModel.signupCandidateOf(userId);
    if (!wayIn.accountId && !wayIn.phone) throw new Err("passkey.error.noOtherWayIn");
    if ((await this.countOfUser(userId)) >= PasskeyModel.maxPerUser)
      throw new Err("passkey.error.tooManyPasskeys", { max: PasskeyModel.maxPerUser });
    return wayIn;
  }
  //? A stolen or forgotten session must not be enough to leave a key that outlives it.
  private async findMissingProof(
    userId: string,
    { createdAt }: RefreshSession,
    password: string | null,
    ip: string | null,
  ): Promise<cnst.PasskeyProof["value"] | null> {
    const recentSince = dayjs().subtract(PasskeyService.recentSigninMinutes, "minute");
    if (createdAt && dayjs(createdAt).isAfter(recentSince)) return null;
    const auth = (await this.userModel.User.pickById(userId, { accountId: true, password: true })) as {
      accountId?: string | null;
      password?: string | null;
    };
    if (!auth.password) return "signin";
    if (!password) return "password";
    const challenge = this.userModel.signChallenge;
    const signinTry = await challenge.takeSigninTry(auth.accountId ?? userId, ip);
    if (signinTry.lock) throw new Err("user.error.tooManySigninAttempts");
    if (!(await SignChallenge.isStoredPasswordMatch(password, auth.password))) {
      challenge.failSignin(signinTry);
      throw new Err("user.error.wrongPassword");
    }
    await challenge.clearSigninFailures(signinTry);
    return null;
  }
  private mailVerified(userId: string, mail: PasskeyMailText) {
    this.mail(userId, async () => ({ ...mail, to: (await this.userService.listVerifiedEmails(userId)).slice(0, 1) }));
  }
  private mail(userId: string, write: () => Promise<(PasskeyMailText & { to: (string | null)[] }) | null>) {
    if (!this.emailApi.configured) return;
    const send = async () => {
      const { to: addresses = [], ...mail } = (await write()) ?? {};
      for (const to of new Set(addresses))
        if (to && !(await this.emailApi.sendMail({ to, ...mail })))
          this.logger.warn(`A passkey mail to user ${userId} was not confirmed by the mail server`);
    };
    void send().catch((error: unknown) =>
      this.logger.warn(`A passkey mail to user ${userId} failed: ${String(error)}`),
    );
  }
}
