import {
  isDialable,
  RandomNickname,
  safeRedirectPath,
  spellAccountId,
  spellPhone,
  withRedirectQuery,
} from "@libs/shared/common";
import {
  isBcryptHash,
  isPasswordMatch,
  MemberPolicy,
  NativeSso,
  type NativeSsoIdentity,
  type NativeSsoResult,
  type NativeSsoStart,
  type ResolvedOAuthOptions,
  SignChallenge,
  SignCode,
  SignupToken,
  type SsoCookie,
  type SsoIdentity,
  ssoSessionCookies,
} from "@libs/shared/srvkit";
import { createOpaqueToken, EmailApi, hashToken, PurpleApi } from "@libs/util/srvkit";
import { dayjs, getEnv } from "akanjs/base";
import { isEmail } from "akanjs/common";
import type { Account } from "akanjs/fetch";
import { OAuthPkce } from "akanjs/server";
import { serve } from "akanjs/service";

import * as cnst from "../cnst";
import type * as db from "../db";
import { Err } from "../dict";
import type * as option from "../option";
import type * as srv from "../srv";

export class SignService extends serve("sign" as const, ({ use, service, env, plug, memory }) => ({
  adminService: service<srv.AdminService>(),
  passkeyService: service<srv.PasskeyService>(),
  settingService: service<srv.SettingService>(),
  userService: service<srv.UserService>(),
  host: use<string>(),
  jwtSecret: use<string>(),
  hosts: use<string[]>(),
  oauthOption: use<ResolvedOAuthOptions>(),
  emailApi: plug(EmailApi),
  purpleApi: plug(PurpleApi),
  nativeSsoPolicy: use<option.NativeSsoPolicy>(),
  signupPolicy: use<option.SignupPolicy>(),
  ssoStarts: memory(Map, { of: cnst.SsoHandoff }),
  ssoCodes: memory(Map, { of: cnst.SsoHandoff }),
  masterPhones: env(() => process.env.MASTER_PHONES?.split(",").map(spellPhone) ?? []),
  masterPhoneCode: env(() => process.env.MASTER_PHONECODE),
  masterEmailCode: env(() => process.env.MASTER_EMAILCODE),
  storeReviewPhone: env(() => spellPhone(process.env.STORE_REVIEW_PHONE ?? "")),
  storeReviewPhoneCode: env(() => process.env.STORE_REVIEW_PHONECODE),
  storeReviewEmails: env(
    () =>
      process.env.STORE_REVIEW_EMAILS?.split(",")
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean) ?? [],
  ),
  storeReviewEmailCode: env(() => process.env.STORE_REVIEW_EMAILCODE),
})) {
  //? A master number skips the text and takes a fixed code, so anywhere but a local or testing run it would prove a
  //? phone nobody holds.
  static honoursMasterPhones() {
    const { operationMode, environment } = getEnv();
    return operationMode === "local" || environment === "testing";
  }
  override onInit() {
    if (!SignService.honoursMasterPhones() && (this.masterPhones.some(Boolean) || this.masterPhoneCode))
      this.logger.warn("MASTER_PHONES and MASTER_PHONECODE are set but ignored outside a local or testing run");
    if (this.storeReviewPhone && this.storeReviewPhoneCode)
      this.logger.info("STORE_REVIEW_PHONE signs in with STORE_REVIEW_PHONECODE and is never texted");
    if (this.storeReviewEmails.length && this.storeReviewEmailCode)
      this.logger.info("STORE_REVIEW_EMAILS sign up with STORE_REVIEW_EMAILCODE and are never mailed");
    this.warnOfUnfinishableSignup();
  }
  private warnOfUnfinishableSignup() {
    const { operationMode, environment } = getEnv();
    if (operationMode !== "local" || environment === "testing") return;
    if (this.emailApi.configured || this.masterEmailCode) return;
    if (!this.signupPolicy.activateVerifies.includes("email")) return;
    this.logger.warn(
      "A sign-up by email ends in a refusal here: the address has to be proven by a mailed code, and no mailer is set. " +
        "Set `mailer` in env/env.server.local.ts, or start with MASTER_EMAILCODE=<six digits>, the code every address " +
        "ending in .test takes without a mail. `signup.activateVerifies` names what a sign-up has to prove",
    );
  }
  private static readonly resettableStatuses: cnst.UserStatus["value"][] = ["active", "dormant"];
  private get userModel() {
    return this.userService.userModel;
  }
  private get challenge() {
    return this.userService.userModel.signChallenge;
  }
  private get codes() {
    return this.userService.userModel.signCodeOf(this.jwtSecret);
  }
  //? `<provider>:<id>` is how SSO rows are keyed, so a typed id in that shape would take a provider sign-up's place.
  static assertSignupAccountId(accountId: string) {
    if (!isEmail(accountId) || accountId.includes(":")) throw new Err("user.error.signupAccountIdNotEmail");
  }
  async setAccountIdInPrepareUser(userId: string, typedId: string) {
    const accountId = spellAccountId(typedId);
    SignService.assertSignupAccountId(accountId);
    await MemberPolicy.assertSignup({ accountId });
    await this.userService.assertOneAccountPerMailbox(accountId);
    const setting = await this.settingService.getActiveSetting();
    const user = await this.userService.getPrepareUser(userId);
    await this.userModel.setAccountIdInPrepareUser(user.id, accountId, setting.resignupDays);
  }
  // The draft and its id land together; the code is mailed after, so a mail failure still reaches the caller.
  async openSignupWithAccountId(typedId: string, requestEmailCode: boolean) {
    const accountId = spellAccountId(typedId);
    SignService.assertSignupAccountId(accountId);
    await MemberPolicy.assertSignup({ accountId });
    await this.userService.assertOneAccountPerMailbox(accountId);
    const setting = await this.settingService.getActiveSetting();
    const ticket = await this.transaction(async () => {
      const opened = await this.userService.openSignup(null);
      await this.userModel.setAccountIdInPrepareUser(opened.userId, accountId, setting.resignupDays);
      return opened;
    });
    if (requestEmailCode) await this.requestEmailCodeInPrepareUser(ticket.userId);
    return ticket;
  }
  // A page that was reloaded no longer knows what an earlier step took, so an unnamed id or number is the draft's own.
  async setPasswordInPrepareUser(userId: string, accountId: string | undefined, password: string) {
    const user = await this.userService.getPrepareUser(userId);
    const draftId = accountId ?? (await this.userModel.getAccountId(user.id));
    await this.userModel.setPasswordInPrepareUser(user.id, draftId, password);
  }
  async signinWithPassword(
    typedId: string,
    password: string,
    account: Account,
    ip: string | null = null,
  ): Promise<db.util.AccessToken> {
    const signinTry = await this.challenge.takeSigninTry(typedId, ip);
    if (signinTry.lock === "caller") throw new Err("user.error.tooManySigninAttempts");
    const accountId = await this.userModel.accountIdHolders.storedIdOf(typedId);
    const resetUser = await this.signinWithResetPassword(accountId, password);
    if (signinTry.lock && !resetUser) throw new Err("user.error.tooManySigninAttempts");
    const user = resetUser ?? (await this.findUserByPassword(accountId, password));
    if (!user) {
      this.challenge.failSignin(signinTry);
      throw new Err("user.error.invalidCredentials");
    }
    await this.challenge.clearSigninFailures(signinTry);
    return await this.userService._issueUserToken(await this.userService._assertSignable(user), account);
  }
  private async signinWithResetPassword(accountId: string, password: string) {
    const userId = await this.userModel.findIdByAccountId(accountId, SignService.resettableStatuses);
    if (!userId || !(await this.challenge.consumeResetPassword(userId, password))) return null;
    await this.userModel.setPasswordInActiveUser(userId, password);
    await this.userModel.revokeRefreshSessions(userId);
    await this.challenge.clearAccountSigninFailures(accountId);
    this.passkeyService.mailKeptAfterNewPassword(userId, accountId);
    return await this.userModel.getUser(userId);
  }
  // Every miss looks the same to the caller, so a sign-in cannot tell which account ids exist.
  private async findUserByPassword(accountId: string, password: string) {
    const auth = (await this.userModel.findByAccountId(accountId, ["active", "dormant", "restricted"], {
      select: { accountId: true, password: true },
    })) as { id: string; password?: string } | null;
    const isMatch = await SignChallenge.isStoredPasswordMatch(password, auth?.password);
    if (!auth?.password || !isMatch) return null;
    //? Skips the length rule: a password stored before hashing may predate it, and this sign-in just proved it.
    if (!isBcryptHash(auth.password)) await this.userModel.storePassword(auth.id, password);
    return await this.userModel.getUser(auth.id);
  }
  async changePassword(userId: string, password: string, prevPassword: string, keptSessionIds: string[] = []) {
    const accountId = await this.userModel.getAccountId(userId);
    const user = await this.getUserByPassword(accountId, prevPassword);
    await this.userModel.setPasswordInActiveUser(user.id, password);
    await this.userModel.revokeRefreshSessionsBut(user.id, (session) => keptSessionIds.includes(session.id));
    this.passkeyService.mailKeptAfterNewPassword(user.id);
    return user;
  }
  private async getUserByPassword(accountId: string, password: string) {
    const auth = (await this.userModel.findByAccountId(accountId, ["active", "dormant", "restricted"], {
      select: { accountId: true, password: true },
    })) as { accountId: string; password: string } | null;
    if (!auth) throw new Err("user.error.noAccount");
    if (!auth.accountId) throw new Err("user.error.noAccountIdInUser");
    if (!auth.password) throw new Err("user.error.noPasswordInUser");
    if (!(await isPasswordMatch(password, auth.password))) throw new Err("user.error.wrongPassword");
    return await this.userModel.pickByAccountId(accountId);
  }
  async requestPhoneCodeForSetPassword(userId: string, phone: string, hash: string) {
    const user = await this.userService.getActiveUser(userId);
    await this.assertPhoneOfUser(user.id, phone);
    await this.registerPhoneCode(user.id, phone, "setPasswordWithSignToken", hash);
  }
  async getSignTokenForSetPassword(userId: string, phone: string, phoneCode: string) {
    const user = await this.userModel.getUser(userId);
    await this.assertPhoneOfUser(user.id, phone);
    const isValid = await this.codes.isPhoneCodeValid(user.id, phone, "setPasswordWithSignToken", phoneCode);
    if (!isValid) throw new Err("user.error.invalidPhoneCode");
    return await this.challenge.setSignToken(user.id, "password");
  }
  private async getPhoneOfUser(userId: string) {
    const { phone } = (await this.userModel.User.pickById(userId, { phone: true })) as { phone?: string };
    if (!phone) throw new Err("user.error.invalidPhoneNumber");
    return phone;
  }
  private async assertPhoneOfUser(userId: string, phone: string) {
    if (spellPhone(await this.getPhoneOfUser(userId)) !== spellPhone(phone))
      throw new Err("user.error.invalidPhoneNumber");
  }
  async setPasswordWithSignToken(userId: string, password: string, signToken: string, keptSessionIds: string[] = []) {
    if ((await this.challenge.consumeSignToken("password", signToken)) !== userId)
      throw new Err("user.error.invalidSignToken");
    await this.userModel.setPasswordInActiveUser(userId, password);
    await this.userModel.revokeRefreshSessionsBut(userId, (session) => keptSessionIds.includes(session.id));
    this.passkeyService.mailKeptAfterNewPassword(userId);
  }
  async setPasswordByAdmin(userId: string, password: string) {
    await this.userService.setPassword(userId, password);
    this.passkeyService.mailKeptAfterNewPassword(userId);
  }
  async setAccountIdByAdmin(userId: string, accountId: string, toAnotherPerson = false) {
    const former = await this.userModel.getAccountId(userId, false);
    const move = async () => await this.userService.setAccountId(userId, accountId);
    if (toAnotherPerson) await this.handOver(userId, move);
    else if (!former || spellAccountId(former) === spellAccountId(accountId)) await move();
    else await this.passkeyService.removeWithMove(userId, move);
  }
  async setPhoneByAdmin(userId: string, phone: string, toAnotherPerson = false) {
    const { phone: former } = (await this.userModel.User.pickById(userId, { phone: true })) as { phone?: string };
    const move = async () => await this.userService.setPhone(userId, phone);
    if (toAnotherPerson) await this.handOver(userId, move);
    else if (!former || spellPhone(former) === spellPhone(phone)) await move();
    else await this.passkeyService.removeWithMove(userId, move);
  }
  //? Security: whoever held the account must be left with no way in that is already open, and with no notification of it.
  private async handOver(userId: string, move: () => Promise<void>) {
    const moveAndSignout = async () => {
      await move();
      await this.userModel.revokeRefreshSessions(userId);
      await this.userModel.keepDeviceTokens(userId, () => false);
    };
    await this.passkeyService.removeWithMove(userId, moveAndSignout, true);
  }
  //? An unknown account, a reset asked again within three minutes and a mail that failed all answer like a sent mail,
  //? so none tells the caller whether the account exists; the earlier mail's password still works.
  //? Security: mailed to the address as the account holds it, never as the caller typed it.
  async resetPassword(typedId: string): Promise<boolean> {
    const accountId = await this.userModel.accountIdHolders.storedIdOf(typedId);
    const userId = await this.userModel.findIdByAccountId(accountId, SignService.resettableStatuses);
    if (!userId || !(await this.challenge.isResetable(userId))) return true;
    await this.challenge.logResetTime(userId);
    this.sendUnheard("A password reset mail", async () => await this.mailResetPassword(userId, accountId));
    return true;
  }
  private async mailResetPassword(userId: string, accountId: string) {
    const password = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
    const { issuer, signinPath } = this.oauthOption;
    const isSent = await this.emailApi
      .sendPasswordResetMail(accountId, password, this.host, undefined, `${issuer}${signinPath}`)
      .catch(() => false);
    if (isSent) await this.challenge.setResetPassword(userId, password);
    else {
      await this.challenge.clearResetTime(userId);
      await this.challenge.setUnconfirmedResetPassword(userId, password);
    }
    return isSent;
  }
  //? Not awaited: the time a mail server takes would tell the caller that the address has an account.
  private sendUnheard(mail: string, send: () => Promise<boolean>) {
    const warn = (why: string) => this.logger.warn(`${mail} ${why}; the caller was answered as if it went`);
    void send().then(
      (isSent) => {
        if (!isSent) warn("was not confirmed by the mail server");
      },
      (error: unknown) => warn(`failed: ${String(error)}`),
    );
  }
  async requestEmailCodeInPrepareUser(userId: string) {
    const user = await this.userService.getPrepareUser(userId);
    const accountId = await this.userModel.getAccountId(user.id);
    await this.codes.assertDomainSignup(accountId);
    await this.codes.countEmailSend(accountId);
    const sent = await this.sendEmailCode(user.id, accountId, "accountId", this.storeReviewEmailCodeOf(accountId));
    if (!sent) throw new Err("user.error.emailCodeMailFailed");
  }
  /*
   * 인증을 통과하면 서명 토큰을 내준다. 다음 단계(비밀번호 설정)가 이 토큰을 되돌려 줘야 통과하므로,
   * 화면을 건너뛰고 엔드포인트를 직접 부르는 것으로는 메일 인증을 우회할 수 없다.
   */
  async verifyEmailInPrepareUser(userId: string, emailCode: string, ip: string | null = null) {
    const user = await this.userService.getPrepareUser(userId);
    const accountId = await this.userModel.getAccountId(user.id);
    const isValid = await this.codes.isEmailCodeValid(user.id, accountId, emailCode, "accountId", ip);
    if (!isValid) throw new Err("user.error.invalidEmailCode");
    await this.userModel.verifyEmailInPrepareUser(user.id, accountId);
    return await this.challenge.setSignToken(user.id, "password");
  }
  //? The code slot is the caller's own, apart from sign-up and reset, and names the address: one address, one account, once.
  async requestEmailCodeInActiveUser(userId: string, email: string) {
    const user = await this.userModel.getActiveUser(userId);
    const address = email.trim().toLowerCase();
    await this.codes.countEmailSend(address);
    if (!(await this.sendEmailCode(user.id, address, "address"))) throw new Err("user.error.emailCodeMailFailed");
  }
  async verifyEmailInActiveUser(userId: string, email: string, emailCode: string) {
    const user = await this.userModel.getActiveUser(userId);
    const address = email.trim().toLowerCase();
    if (!(await this.codes.isEmailCodeValid(user.id, address, emailCode, "address")))
      throw new Err("user.error.invalidEmailCode");
    await this.userModel.addVerifiedEmail(user.id, address);
  }
  async setPasswordInPrepareUserWithSignToken(userId: string, password: string, signToken: string) {
    const user = await this.userService.getPrepareUser(userId);
    if ((await this.challenge.consumeSignToken("password", signToken)) !== user.id)
      throw new Err("user.error.invalidSignToken");
    const accountId = await this.userModel.getAccountId(user.id);
    await this.userModel.setPasswordInPrepareUser(user.id, accountId, password);
  }
  /*
   * 사용자가 직접 새 비밀번호를 정하는 재설정. 위의 `resetPassword` 는 임시 비밀번호를 메일로 쏘는
   * 다른 흐름이라 섞지 않는다 — 그쪽은 메일을 한 번 보는 것만으로 계정이 넘어간다.
   *
   * 계정이 없어도 같은 응답을 주고 아무것도 보내지 않는다. 오류로 갈라 주면 이 엔드포인트가 곧
   * "이 메일이 가입돼 있는가" 를 묻는 조회창이 된다.
   */
  async requestEmailCodeForResetPassword(typedId: string) {
    const spelledId = spellAccountId(typedId);
    if (!isEmail(spelledId)) throw new Err("user.error.invalidAccountId");
    //? Counted before the lookup and apart from sign-up's codes: a limit only an account can reach would tell which has one.
    await this.codes.countEmailSend(spelledId, "emailCodeResets");
    const accountId = await this.userModel.accountIdHolders.storedIdOf(typedId);
    const userId = await this.userModel.findIdByAccountId(accountId, SignService.resettableStatuses);
    //? An address without an account holds a code nobody is sent, so wrong guesses run out for it as for one with an account.
    if (!userId) {
      await this.codes.registerEmailCode(SignService.noAccountSlotOf(accountId), accountId, this.generateCode());
      return;
    }
    const emailCode = await this.registerEmailCode(userId, accountId);
    this.sendUnheard("A password reset code", async () => await this.mailEmailCode(accountId, emailCode));
  }
  private static noAccountSlotOf(accountId: string) {
    return `noAccount:${accountId.toLowerCase()}`;
  }
  async verifyEmailCodeForResetPassword(typedId: string, emailCode: string, ip: string | null = null) {
    const accountId = await this.userModel.accountIdHolders.storedIdOf(typedId);
    const userId = await this.userModel.findIdByAccountId(accountId, SignService.resettableStatuses);
    const slot = userId ?? SignService.noAccountSlotOf(accountId);
    const isValid = await this.codes.isEmailCodeValid(slot, accountId, emailCode, "accountId", ip);
    if (!userId || !isValid) throw new Err("user.error.invalidEmailCode");
    //? Proven as the sign-up code proves it, for an account an administrator moved here: mails about it go to proven addresses.
    await this.userModel.verifyEmailInPrepareUser(userId, accountId);
    return await this.challenge.setSignToken(userId, "password");
  }
  async resetPasswordWithSignToken(typedId: string, password: string, signToken: string) {
    const accountId = await this.userModel.accountIdHolders.storedIdOf(typedId);
    const userId = await this.userModel.findIdByAccountId(accountId, SignService.resettableStatuses);
    if (!userId || (await this.challenge.consumeSignToken("password", signToken)) !== userId)
      throw new Err("user.error.invalidSignToken");
    await this.userModel.setPasswordInActiveUser(userId, password);
    // 비밀번호가 바뀌면 남아 있던 세션은 전부 끊는다 — 탈취당한 쪽이 계속 들어와 있으면 재설정이 무의미하다.
    await this.userModel.revokeRefreshSessions(userId);
    await this.challenge.clearAccountSigninFailures(accountId);
    this.passkeyService.mailKeptAfterNewPassword(userId, accountId);
  }
  private async sendEmailCode(
    userId: string,
    accountId: string,
    purpose: "accountId" | "address" = "accountId",
    fixedCode: string | null = null,
  ) {
    const emailCode = await this.registerEmailCode(userId, accountId, purpose, fixedCode);
    return !!fixedCode || (await this.mailEmailCode(accountId, emailCode));
  }
  private async registerEmailCode(
    userId: string,
    accountId: string,
    purpose: "accountId" | "address" = "accountId",
    fixedCode: string | null = null,
  ) {
    if (!isEmail(accountId)) throw new Err("user.error.invalidAccountId");
    const masterCode = this.isMasterEmail(accountId) ? this.masterEmailCode : null;
    const emailCode = fixedCode ?? (masterCode || this.generateCode());
    await this.codes.registerEmailCode(userId, accountId, emailCode, purpose);
    return emailCode;
  }
  private async mailEmailCode(accountId: string, emailCode: string) {
    if (this.isMasterEmail(accountId)) return true;
    return await this.emailApi.sendVerificationCodeMail(accountId, emailCode, this.host);
  }
  //? Listed addresses must be mailboxes we hold; reset and adding an address always mail a fresh code.
  private storeReviewEmailCodeOf(accountId: string) {
    const address = accountId.trim().toLowerCase();
    return this.storeReviewEmailCode && this.storeReviewEmails.includes(address) ? this.storeReviewEmailCode : null;
  }
  // Reserved test domains (RFC 2606) cannot receive mail, so the master code can never vouch for a real mailbox.
  private isMasterEmail(accountId: string) {
    return !!this.masterEmailCode && /\.(test|example|invalid|localhost)$/i.test(accountId.split("@")[1] ?? "");
  }
  private generateCode() {
    for (;;) {
      const value = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
      //? 4_294_000_000 is the largest multiple of 1_000_000 below 2^32; redrawing above it keeps every code equally likely.
      if (value < 4_294_000_000) return String(value % 1_000_000).padStart(6, "0");
    }
  }

  async userExistsHasPhone(phone: string) {
    return !!(await this.userModel.findIdByPhone(phone, ["active", "dormant", "restricted"]));
  }
  private async getUserIdByPhone(phone: string) {
    const userId = await this.userModel.findIdByPhone(phone, ["active", "dormant", "restricted"]);
    if (!userId) throw new Err("user.error.invalidPhoneNumber");
    return userId;
  }
  async setPhoneInPrepareUser(userId: string, phone: string, hash: string) {
    await MemberPolicy.assertSignup({ phone: spellPhone(phone) });
    const setting = await this.settingService.getActiveSetting();
    const user = await this.userService.getPrepareUser(userId);
    await this.userModel.setPhoneInPrepareUser(user.id, phone, setting.resignupDays);
    await this.registerPhoneCode(user.id, phone, "setPhoneInPrepareUser", hash);
  }
  async startPhoneSign(phone: string, hash: string, signupToken?: string | null) {
    if (await this.userExistsHasPhone(phone)) {
      await this.passUnanswered(this.requestPhoneCodeForSignin(phone, hash));
      return null;
    }
    await MemberPolicy.assertSignup({ phone: spellPhone(phone) });
    const setting = await this.settingService.getActiveSetting();
    const ticket = await this.transaction(async () => {
      const opened = await this.userService.openSignup(signupToken);
      await this.userModel.setPhoneInPrepareUser(opened.userId, phone, setting.resignupDays);
      return opened;
    });
    await this.passUnanswered(this.registerPhoneCode(ticket.userId, phone, "setPhoneInPrepareUser", hash));
    return ticket;
  }
  //? A failure would drop the signup token with the answer, and the late text would bring a code no page takes.
  private async passUnanswered(texting: Promise<void>) {
    await texting.catch((error: unknown) => {
      if (!Err.is(error, "util.error.textUnanswered")) throw error;
    });
  }
  async verifyPhoneInPrepareUser(
    userId: string,
    typedPhone: string | undefined,
    phoneCode: string,
    ip: string | null = null,
  ) {
    const user = await this.userService.getPrepareUser(userId);
    const phone = typedPhone ?? (await this.getPhoneOfUser(user.id));
    const isValid = await this.codes.isPhoneCodeValid(userId, phone, "setPhoneInPrepareUser", phoneCode, ip);
    if (!isValid) throw new Err("user.error.invalidPhoneCode");
    return await this.userModel.verifyPhoneInPrepareUser(user.id, phone);
  }
  // The code goes to the new number, so only its holder can move the account onto it.
  async requestPhoneCodeForChangePhone(userId: string, phone: string, hash: string) {
    const user = await this.userService.getActiveUser(userId);
    if (!isDialable(phone)) throw new Err("user.error.invalidPhoneNumber");
    if (await this.userExistsHasPhone(phone)) throw new Err("user.error.phoneAlreadyExists");
    await this.registerPhoneCode(user.id, phone, "setPhoneInActiveUser", hash);
  }
  async setPhoneInActiveUser(userId: string, phone: string, phoneCode: string) {
    const user = await this.userService.getActiveUser(userId);
    const isValid = await this.codes.isPhoneCodeValid(user.id, phone, "setPhoneInActiveUser", phoneCode);
    if (!isValid) throw new Err("user.error.invalidPhoneCode");
    return await this.userModel.setPhoneInActiveUser(user.id, phone);
  }
  // The code goes only to the number already on an account; the caller never learns whose account it is.
  async requestPhoneCodeForSignin(phone: string, hash: string) {
    await this.registerPhoneCode(await this.getUserIdByPhone(phone), phone, "signinWithSignToken", hash);
  }
  async getSignTokenForSignin(phone: string, phoneCode: string, ip: string | null = null) {
    const userId = await this.getUserIdByPhone(phone);
    const isValid = await this.codes.isPhoneCodeValid(userId, phone, "signinWithSignToken", phoneCode, ip);
    if (!isValid) throw new Err("user.error.invalidPhoneCode");
    return await this.challenge.setSignToken(userId, "signin");
  }
  async signinWithPhoneCode(phone: string, phoneCode: string, account?: Account, ip: string | null = null) {
    return await this.signinWithSignToken(await this.getSignTokenForSignin(phone, phoneCode, ip), account);
  }

  // A text costs money and lands on someone's phone, so a number takes a bounded number of them a day.
  private async registerPhoneCode(userId: string, typedPhone: string, purpose: string, hash: string) {
    const phone = spellPhone(typedPhone);
    const user = await this.userModel.getUser(userId);
    if (!(await this.challenge.takeSendSlot("phoneCodeSends", phone, SignCode.limits.dailyTexts)))
      throw new Err("user.error.tooManyPhoneCodes");
    const storeReviewCode = this.storeReviewCodeOf(phone, purpose);
    const dryrun = !!storeReviewCode || (SignService.honoursMasterPhones() && this.masterPhones.includes(phone));
    const phoneCode = storeReviewCode ?? (dryrun && this.masterPhoneCode ? this.masterPhoneCode : this.generateCode());
    await this.codes.registerPhoneCode(user.id, phone, purpose, phoneCode);
    // `hash` is appended to the text as-is for Android's SMS Retriever, which only ever needs an 11-char app hash.
    const appHash = /^[A-Za-z0-9+/]{1,11}$/.test(hash) ? hash : "";
    if (!dryrun) await this.purpleApi.sendPhoneCode(phone, phoneCode, appHash);
  }
  //? App Store review signs in from abroad and cannot take a Korean text, so one number takes a fixed code in every
  //? environment; it must be a number no SIM holds, or the code would prove a stranger's phone. Sign-up admits it only
  //? while no account holds the number; moving an account onto it or resetting a password never does.
  private storeReviewCodeOf(phone: string, purpose: string) {
    const isReviewPurpose = purpose === "signinWithSignToken" || purpose === "setPhoneInPrepareUser";
    return isReviewPurpose && this.storeReviewPhone && this.storeReviewPhoneCode && phone === this.storeReviewPhone
      ? this.storeReviewPhoneCode
      : null;
  }
  async signinWithSignToken(signToken: string, account?: Account) {
    const userId = await this.challenge.consumeSignToken("signin", signToken);
    if (!userId) throw new Err("user.error.invalidSignToken");
    const user = await this.userService._assertSignable(await this.userService.getUser(userId));
    return await this.userService._issueUserToken(user, account);
  }

  async handleSsoCallback(
    identity: SsoIdentity,
    ssoType: cnst.SsoType["value"],
    ssoCookie: SsoCookie,
    account?: Account,
  ): Promise<{ cookie?: { [key: string]: string }; redirect: string }> {
    if (ssoCookie.ssoFor === "admin") {
      const accessToken = await this.adminService.ssoSigninAdmin(identity.accountId, ssoType, account);
      return {
        cookie: ssoSessionCookies(accessToken.jwt, accessToken.refreshToken ?? "", "admin"),
        redirect: safeRedirectPath(ssoCookie.adminRedirect, "/admin"),
      };
    }
    const signin = await this.resolveSsoUser(identity, ssoType, { account, signupToken: ssoCookie.signupToken });
    if (signin.prepareUserId)
      return {
        cookie: { [SignupToken.cookieKey()]: signin.signupToken ?? "" },
        redirect: withRedirectQuery(safeRedirectPath(ssoCookie.signupRedirect, "/"), { userId: signin.prepareUserId }),
      };
    return {
      cookie: ssoSessionCookies(signin.jwt ?? "", signin.refreshToken ?? "", "user"),
      redirect: safeRedirectPath(ssoCookie.signinRedirect, "/"),
    };
  }
  //? A native sign-in keeps no cookie on the host it called, so the provider may send its code to another of the app's hosts.
  nativeSsoOrigin(ssoType: cnst.SsoType["value"]) {
    return this.nativeSsoPolicy.primaryHostFor.includes(ssoType) ? `https://${this.host}` : null;
  }
  async startNativeSso(ssoType: cnst.SsoType["value"], start: NativeSsoStart): Promise<string> {
    await MemberPolicy.assertSso(ssoType);
    if (!this.nativeSsoPolicy.callbackSchemes.includes(start.callbackScheme))
      throw new Err("user.error.ssoCallbackSchemeNotAllowed", { scheme: start.callbackScheme });
    const state = createOpaqueToken();
    const expiresAt = dayjs().add(NativeSso.startMinutes, "minute");
    await this.ssoStarts.set(hashToken(state), new cnst.SsoHandoff().set({ ssoType, ...start, expiresAt }), {
      expireAt: expiresAt,
    });
    return state;
  }
  async takeNativeSso(state: string | null) {
    if (!state) return null;
    return (await this.ssoStarts.getDel(hashToken(state))) ?? null;
  }
  async handOffNativeSso(start: cnst.SsoHandoff, identify: () => Promise<NativeSsoIdentity>): Promise<NativeSsoResult> {
    try {
      const identity = await identify();
      await this.moveLegacySsoAccount(identity, start.ssoType);
      const code = createOpaqueToken();
      const expiresAt = dayjs().add(NativeSso.codeSeconds, "second");
      const { accountId, nickname, appleRefreshToken } = identity;
      const handoff = new cnst.SsoHandoff().set(start).set({ accountId, nickname, appleRefreshToken, expiresAt });
      await this.ssoCodes.set(hashToken(code), handoff, { expireAt: expiresAt });
      return { code };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }
  async exchangeNativeSsoCode(code: string, codeVerifier: string, account?: Account): Promise<cnst.SsoSignin> {
    const handoff = await this.ssoCodes.getDel(hashToken(code));
    if (
      !handoff?.accountId ||
      dayjs(handoff.expiresAt).isBefore(dayjs()) ||
      !OAuthPkce.verify(codeVerifier, handoff.codeChallenge)
    )
      throw new Err("user.error.invalidSsoCode");
    const identity = {
      accountId: handoff.accountId,
      nickname: handoff.nickname ?? "",
      appleRefreshToken: handoff.appleRefreshToken ?? undefined,
    };
    return await this.resolveSsoUser(identity, handoff.ssoType, { account });
  }
  private async moveLegacySsoAccount(
    {
      accountId,
      legacyAccountId,
      verifiedEmails = [],
    }: Pick<SsoIdentity, "accountId" | "legacyAccountId" | "verifiedEmails">,
    ssoType: cnst.SsoType["value"],
  ) {
    if (!legacyAccountId) return;
    const moved = await this.userModel.renameSsoAccountId(legacyAccountId, accountId, ssoType, verifiedEmails);
    if (moved.unprovenUserId)
      this.logger.warn(
        `${ssoType} user ${moved.unprovenUserId} kept its legacy id: no provider-verified address matches`,
      );
  }
  protected async resolveSsoUser(
    identity: SsoIdentity,
    ssoType: cnst.SsoType["value"],
    { account, signupToken }: { account?: Account; signupToken?: string | null } = {},
  ): Promise<cnst.SsoSignin> {
    const { nickname, appleRefreshToken } = identity;
    await MemberPolicy.assertSso(ssoType);
    await this.moveLegacySsoAccount(identity, ssoType);
    const accountId = await this.userModel.accountIdHolders.storedIdOf(identity.accountId);
    const userId = await this.userModel.findIdByAccountId(accountId, ["active", "restricted", "dormant"]);
    if (userId) {
      const user = await this.userService._assertSignable(await this.getActiveUserBySso(accountId, ssoType));
      if (appleRefreshToken) await this.userModel.setAppleRefreshToken(user.id, appleRefreshToken);
      const { jwt, refreshToken } = await this.userService._issueUserToken(user, account);
      return new cnst.SsoSignin().set({ jwt, refreshToken });
    }
    await MemberPolicy.assertSignup({ accountId, ssoType });
    const setting = await this.settingService.getActiveSetting();
    const { userId: prepareUserId, signupToken: nextSignupToken } = await this.userService.openSignup(signupToken);
    const user = await this.userService.getPrepareUser(prepareUserId);
    await this.userModel.setSsoInPrepareUser(user.id, accountId, ssoType, setting.resignupDays);
    if (appleRefreshToken) await this.userModel.setAppleRefreshToken(user.id, appleRefreshToken);
    // 가입 화면에서 닉네임을 따로 받지 않는다 — SSO 프로필 이름을 그대로 쓰고, 비면 이메일 아이디에서, 둘 다 없으면(Apple) 무작위 두 단어로 만든다.
    if (!user.nickname)
      await user
        .rename(
          await this.userModel.makeUniqueNickname(nickname || (isEmail(accountId) ? accountId : RandomNickname.of())),
        )
        .save();
    return new cnst.SsoSignin().set({ prepareUserId: user.id, signupToken: nextSignupToken });
  }
  private async getActiveUserBySso(accountId: string, ssoType: cnst.SsoType["value"]) {
    const auth = (await this.userModel.pickByAccountId(accountId, ["active", "restricted", "dormant"], {
      select: { accountId: true, verifies: true },
    })) as Pick<db.User, "id" | "verifies">;
    if (!auth.verifies.includes(ssoType)) throw new Err("user.error.noVerifiesInUser", { ssoType });
    return await this.userModel.getUser(auth.id);
  }
}
