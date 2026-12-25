import type { Me, Self } from "@libs/shared/common";
import {
  type AuthTokenMeta,
  browserRefreshGraceMs,
  DepartedMembers,
  type DepartureHooks,
  emitSecuritySignal,
  isAgentToken,
  type LeavePolicy,
  MemberPolicy,
  PageSession,
  type RefreshSession,
  type RefreshSessionKind,
  type RenewedSession,
  RevokedSessions,
  type RotateRefreshSessionOptions,
  SelfSeen,
  type SessionAttemptIds,
  type SessionRefreshTokens,
  SigninClient,
  SignupToken,
  SsoProvider,
  WebSession,
} from "@libs/shared/srvkit";
import { type Dayjs, dayjs } from "akanjs/base";
import { decodeJwtPayload, isEmail } from "akanjs/common";
import type { Account } from "akanjs/fetch";
import { serve } from "akanjs/service";
import * as cnst from "../cnst";
import * as db from "../db";
import { Err } from "../dict";
import type * as option from "../option";
import type * as srv from "../srv";
import { User } from "./user.document";

const summaryCounterOf = {
  prepare: "prepareUser",
  active: "activeUser",
  dormant: "dormantUser",
  restricted: "restrictedUser",
} as const;

//? A named kind means the request is not the device's (a CLI approved in a browser, an operator's "sign in as").
interface SessionIssueOption {
  kind?: RefreshSessionKind;
  isSignup?: boolean;
}

export class UserService extends serve(db.user, ({ use, service }) => ({
  adminService: service<srv.AdminService>(),
  fileService: service<srv.FileService>(),
  securityService: service<srv.util.SecurityService>(),
  settingService: service<srv.SettingService>(),
  summaryService: service<srv.SummaryService>(),
  jwtSecret: use<string>(),
  signupPolicy: use<option.SignupPolicy>(),
  leavePolicy: use<LeavePolicy>(),
})) {
  override onInit() {
    SelfSeen.use(async (userId) => await this.userModel.markSeen(userId));
    PageSession.use((refreshTokens, attemptIds) => this.renewPageSession(refreshTokens, attemptIds));
  }
  //? An empty one passes: a sign-up may finish without a nickname, and that member still saves the rest of the profile.
  override _preUpdate(_userId: string, data: Partial<db.User>) {
    if (data.nickname) User.assertNickname(data.nickname);
    return data;
  }
  override async _postRemove(user: db.User) {
    await this.userModel.signChallenge.recordLeave(await this.userModel.getLeaveKeys(user.id));
    await this.userModel.revokeRefreshSessions(user.id);
    await this.summaryService.decValue(summaryCounterOf[user.status]);
    const appleRefreshToken = await this.userModel.findAppleRefreshToken(user.id);
    if (appleRefreshToken) await this.afterCommit(() => void this.revokeAppleSignin(user.id, appleRefreshToken));
    return user;
  }
  private async revokeAppleSignin(userId: string, appleRefreshToken: string) {
    if (!(await SsoProvider.revokeApple(appleRefreshToken))) {
      this.logger.warn(`Apple did not revoke the sign-in of removed user ${userId}; its row keeps the token`);
      return;
    }
    await this.userModel
      .forgetAppleRefreshToken(userId)
      .catch((error: unknown) => this.logger.warn(`Dropping the Apple token of ${userId} failed: ${String(error)}`));
  }
  async getUserIdHasNickname(nickname: string) {
    return await this.userModel.findIdByNickname(nickname, "active");
  }
  async makeSelf(user: db.User): Promise<Self> {
    const imageId = user.image ?? user.images[0];
    const image = imageId ? await this.fileService.getFile(imageId) : null;
    return {
      id: user.id,
      nickname: user.nickname,
      roles: user.roles,
      image: image ? { url: image.url, imageSize: image.imageSize as [number, number] } : null,
      profileStatus: user.profileStatus,
      status: user.status,
      removedAt: user.removedAt ?? null,
    };
  }
  //? Security: a token minted for an agent is narrower than a session, so its identity never moves into one.
  // The admin identity a browser also holds rides along only while its own session is live, with its current roles.
  async _carryAdminIdentity(account?: Account): Promise<{ me?: Me; meSid?: string }> {
    const { me, meSid } = (account ?? {}) as { me?: Me; meSid?: string };
    if (!me || !meSid || isAgentToken(account) || (await RevokedSessions.has(meSid, { failClosed: true }))) return {};
    const current = await this.adminService.findMe(me.id);
    return current ? { me: current, meSid } : {};
  }
  async _issueUserToken(
    user: db.User,
    account?: Account,
    userAgent?: string,
    { kind, isSignup }: SessionIssueOption = {},
  ): Promise<db.util.AccessToken> {
    const client = kind ? { kind } : SigninClient.of(account);
    const device = { ...client, ...(userAgent ? { userAgent } : {}) };
    const isNewDevice =
      !isSignup &&
      device.kind !== "signinAs" &&
      SigninClient.isNewAmong(device, await this.userModel.listRefreshSessions(user.id));
    const { refreshToken, refreshTokenHash, refreshTokenExpiresAt } = this.securityService.createRefreshToken();
    const session = await this.userModel.createRefreshSession(
      user.id,
      refreshTokenHash,
      refreshTokenExpiresAt,
      device.userAgent,
      undefined,
      device,
    );
    if (isNewDevice)
      emitSecuritySignal({
        kind: "newDeviceSignin",
        subject: "user",
        subjectId: user.id,
        sessionId: session.id,
        device,
      });
    const self = await this.makeSelf(user);
    const accessToken = await this.securityService.signAccessToken(
      { ...(await this._carryAdminIdentity(account)), self, selfSid: session.id },
      { sid: session.id, jti: crypto.randomUUID(), expiresAt: WebSession.accessTokenExpiresAt() },
    );
    return { ...accessToken, refreshToken };
  }
  async listSigninSessions(userId: string) {
    const heads = new Map<string, RefreshSession>();
    for (const session of await this.userModel.listRefreshSessions(userId)) {
      if (session.clientId) continue;
      const known = heads.get(session.id);
      if (!known || dayjs(known.expiresAt).isBefore(dayjs(session.expiresAt))) heads.set(session.id, session);
    }
    return [...heads.values()];
  }
  async revokeSigninSession(userId: string, sessionId: string) {
    if (!(await this.listSigninSessions(userId)).some((session) => session.id === sessionId)) return false;
    await this.userModel.revokeRefreshSession(userId, sessionId);
    await this.userModel.keepDeviceTokens(userId, (each) => each.sessionId !== sessionId);
    return true;
  }
  async revokeOtherSigninSessions(userId: string, keptSessionId: string, pushDeviceId: string | null = null) {
    const revokedIds = await this.userModel.revokeRefreshSessionsBut(
      userId,
      (session) => !!session.clientId || session.id === keptSessionId,
    );
    await this.userModel.keepDeviceTokens(userId, (each) =>
      each.sessionId ? each.sessionId === keptSessionId : !!pushDeviceId && each.deviceId === pushDeviceId,
    );
    return revokedIds.length;
  }
  async refreshUserToken(
    refreshToken: string,
    account?: Account,
    options: Pick<RotateRefreshSessionOptions, "graceMs" | "attemptId" | "reuseRevokes" | "device"> = {},
  ): Promise<db.util.AccessToken> {
    const nextRefreshToken = this.securityService.createRefreshToken();
    const session = await this.userModel.rotateRefreshSession(
      this.securityService.hashRefreshToken(refreshToken),
      nextRefreshToken.refreshTokenHash,
      nextRefreshToken.refreshTokenExpiresAt,
      { device: SigninClient.of(account), ...options },
    );
    const user = await this._assertSignable(await this.getUser(session.subjectId));
    const self = await this.makeSelf(user);
    const accessToken = await this.securityService.signAccessToken(
      { ...(await this._carryAdminIdentity(account)), self, selfSid: session.id },
      { sid: session.id, jti: crypto.randomUUID(), expiresAt: WebSession.accessTokenExpiresAt() },
    );
    return { ...accessToken, refreshToken: nextRefreshToken.refreshToken };
  }
  //? Security: each identity returns on its own refresh token; the expired access token vouches for neither.
  async renewPageSession(
    { user, admin }: SessionRefreshTokens,
    attemptIds: SessionAttemptIds = {},
  ): Promise<RenewedSession | null> {
    const optionsOf = (attemptId?: string) => ({ graceMs: browserRefreshGraceMs, attemptId });
    const renewed = async (kind: "user" | "admin", renew: () => Promise<db.util.AccessToken>) => {
      try {
        return await renew();
      } catch (error) {
        this.logger.verbose(
          `${kind} session not renewed for a page: ${error instanceof Error ? error.message : error}`,
        );
        return null;
      }
    };
    const adminToken = admin
      ? await renewed("admin", () =>
          this.adminService.refreshAdminToken(admin, undefined, undefined, optionsOf(attemptIds.admin)),
        )
      : null;
    const account = adminToken ? decodeJwtPayload<Account>(adminToken.jwt) : undefined;
    const userToken = user
      ? await renewed("user", () => this.refreshUserToken(user, account, optionsOf(attemptIds.user)))
      : null;
    const jwt = userToken?.jwt ?? adminToken?.jwt;
    if (!jwt) return null;
    return {
      jwt,
      refreshTokens: { user: userToken?.refreshToken ?? undefined, admin: adminToken?.refreshToken ?? undefined },
    };
  }
  async getPrepareUser(userId: string) {
    return await this.userModel.getPrepareUser(userId);
  }
  async getActiveUser(userId: string) {
    return await this.userModel.getActiveUser(userId);
  }
  async generatePrepareUser(userId?: string | null) {
    const draft = userId ? await this.userModel.findPrepareUser(userId) : null;
    if (draft) return draft;
    const user = await this.userModel.createPrepareUser();
    await this.summaryService.incValue("prepareUser");
    return user;
  }
  async openSignup(signupToken?: string | null) {
    const resumeId = signupToken ? await SignupToken.verify(signupToken, this.jwtSecret) : null;
    const user = await this.generatePrepareUser(resumeId);
    return new cnst.SignupTicket().set({ userId: user.id, signupToken: await this.issueSignupToken(user.id) });
  }
  async issueSignupToken(userId: string) {
    await this.userModel.keepSignupUntil(userId, dayjs().add(SignupToken.seconds, "second"));
    return await SignupToken.sign(userId, this.jwtSecret);
  }
  //? A day past the last token: a server of the version before, still up during a deploy, hands out tokens it notes nowhere.
  async purgeEndedSignups() {
    const purgedNum = await this.userModel.purgeEmptySignupsEndedBefore(dayjs().subtract(1, "day"));
    if (!purgedNum) return;
    await this.summaryService.decValue("prepareUser", purgedNum);
    this.logger.info(`Purged ${purgedNum} sign-ups opened and left empty`);
  }
  async isAccountIdTaken(accountId: string) {
    return await this.userModel.accountIdHolders.exists(accountId);
  }
  // Does nothing unless the app set `leave.purgeAfterDays`.
  async purgeDepartures({ purgePasskeys }: Pick<DepartureHooks, "purgePasskeys">) {
    const { purgeAfterDays } = this.leavePolicy;
    if (purgeAfterDays === null) return;
    const departed = new DepartedMembers(this.userModel.User);
    const { emptiedNum, failures, keptPictures } = await departed.empty({
      fieldsNaming: async (fileIds) => await this.fileService.fieldsNaming(fileIds),
      erasePicture: async (fileId, userId) => await this.fileService.eraseUpload(fileId, userId),
      revokeApple: async (userId, appleRefreshToken) => await this.revokeAppleSignin(userId, appleRefreshToken),
      purgePasskeys,
    });
    const purgedNum = await departed.purgeRemovedBefore(dayjs().subtract(purgeAfterDays, "day"));
    if (emptiedNum || purgedNum)
      this.logger.info(`Emptied ${emptiedNum} rows of members who left, and purged ${purgedNum}`);
    if (keptPictures.length)
      this.logger.warn(
        `Pictures of members who left stay: ${keptPictures
          .map(({ fileId, shownIn }) => `${fileId} (${shownIn ? `shown in ${shownIn}` : "no upload of theirs"})`)
          .join(", ")}`,
      );
    const [first] = failures;
    if (first)
      this.logger.error(
        `${failures.length} members who left still have a picture or a passkey, and the next run tries again; ${first.userId}: ${String(first.error)}`,
      );
  }
  async getAccountId<Throw extends boolean = true>(
    userId: string,
    throwError: Throw = true as Throw,
  ): Promise<Throw extends true ? string : string | null> {
    return await this.userModel.getAccountId(userId, throwError);
  }
  // An email-proving verify vouches only for the accountId it was earned under; the rest were each proven by a code.
  async listVerifiedEmails(userId: string) {
    return (await this.collectVerifiedEmails(userId)).emails;
  }
  async listVerifiedEmailEntries(userId: string) {
    const { accountId, emails } = await this.collectVerifiedEmails(userId);
    const accountAddress = accountId?.trim().toLowerCase();
    const entryMap = new Map<string, cnst.VerifiedEmail>();
    for (const email of emails) {
      const address = email.trim().toLowerCase();
      if (!entryMap.has(address))
        entryMap.set(address, new cnst.VerifiedEmail().set({ email, isAccountId: address === accountAddress }));
    }
    return [...entryMap.values()];
  }
  async removeVerifiedEmail(userId: string, email: string) {
    const user = await this.getUser(userId);
    const address = email.trim().toLowerCase();
    const accountId = await this.userModel.getAccountId(user.id, false);
    if (accountId?.trim().toLowerCase() === address) throw new Err("user.error.signinEmailNotRemovable");
    await this.userModel.removeVerifiedEmail(user.id, address);
  }
  private async collectVerifiedEmails(userId: string) {
    const user = await this.getUser(userId);
    const accountId = await this.userModel.getAccountId(user.id, false);
    const isProven = user.verifies.some((verify) => cnst.Verify.isEmailProof(verify));
    const provenAccountId = accountId && isEmail(accountId) && isProven ? [accountId] : [];
    const emails = [...new Set([...provenAccountId, ...(await this.userModel.getVerifiedEmails(user.id))])];
    return { accountId, emails };
  }
  async setNickname(userId: string, nickname: string) {
    const user = await this.getUser(userId);
    return await user.rename(nickname).save();
  }
  async setImages(userId: string, images: string[]) {
    const user = await this.getUser(userId);
    return await user.set({ images }).save();
  }
  // An id already on the row passes, so a profile set before files recorded their uploader stays editable.
  async canSetImages(userId: string, uploaderId: string, fileIds: string[]) {
    const user = await this.getUser(userId);
    const kept = new Set([user.image, ...user.images]);
    return await this.fileService.isUploadedBy(
      fileIds.filter((id) => !kept.has(id)),
      uploaderId,
    );
  }
  async firstJoinJourney(userId: string) {
    const user = await this.getUser(userId);
    await this.userModel.setJourney(user.id, "firstJoin");
  }
  // dormant → active; any other status is left as it is, so repeating the call moves no counter.
  async wakeUser(userId: string) {
    const user = await this.getUser(userId);
    if (user.status !== "dormant") return user;
    await this.userModel.setJourney(user.id, "returned");
    const awake = await user.set({ status: "active" }).save();
    await this.summaryService.moveValue("dormantUser", "activeUser");
    return awake;
  }
  // active → dormant.
  async dormantUser(userId: string) {
    const user = await this.getUser(userId);
    if (user.status !== "active") return user;
    const dormant = await user.set({ status: "dormant" }).save();
    await this.summaryService.moveValue("activeUser", "dormantUser");
    return dormant;
  }
  // One gate for every sign-in path. A restriction that ran out is lifted here as well as by the sweep.
  async _assertSignable(user: db.User) {
    if (user.status === "prepare") throw new Err("user.error.userNotActivated");
    if (user.status !== "restricted") return user;
    const restrictInfo = await this.userModel.getRestrictInfo(user.id);
    if (restrictInfo && dayjs(restrictInfo.until).isAfter(dayjs()))
      throw new Err("user.error.userRestricted", { until: dayjs(restrictInfo.until).format("YYYY-MM-DD HH:mm") });
    return await this.releaseUser(user.id);
  }

  async addBadgeCount(userId: string) {
    await this.userModel.addBadgeCount(userId);
    return await this.getUser(userId);
  }

  async subBadgeCount(userId: string) {
    await this.userModel.subBadgeCount(userId);
    return await this.getUser(userId);
  }

  //? The device leaves with the session: a phone handed to the next person must not keep this account's pushes, also
  //? one installed before it kept a device id, whose token only its session names.
  async signoutUser(account: Account<{ self?: Self } & AuthTokenMeta>, pushDeviceId: string | null = null) {
    if (!account.self) return { jwt: "" };
    const sessionId = account.selfSid ?? account.sid;
    await this.userModel.revokeRefreshSession(account.self.id, sessionId);
    await this.userModel.keepDeviceTokens(
      account.self.id,
      (each) => !(pushDeviceId && each.deviceId === pushDeviceId) && !(sessionId && each.sessionId === sessionId),
    );
    return { jwt: "" };
  }
  // prepare → active. Policies agreed on the activating screen land with the activation, or not at all.
  async activateUser(userId: string, account?: Account, agreePolicies: string[] = []) {
    if (MemberPolicy.asksOnSignup) await MemberPolicy.assertSignup(await this.userModel.signupCandidateOf(userId));
    const user = await this.activateDraft(userId, async (draft) => {
      const { activateVerifies, idlessActivateVerifies } = this.signupPolicy;
      const accountId = await this.userModel.getAccountId(draft.id, false);
      const proofs = accountId && isEmail(accountId) ? activateVerifies : idlessActivateVerifies;
      if (proofs.length && !draft.verifies.some((verify) => proofs.includes(verify)))
        throw new Err("user.error.signupNotVerified");
      if (agreePolicies.length) draft.set({ agreePolicies });
    });
    return await this._issueUserToken(user, account, undefined, { isSignup: true });
  }
  async activateUserByAdmin(userId: string) {
    return await this.activateDraft(userId);
  }
  // An account may have taken the draft's id or number since the draft did, so both are looked up again here.
  private async activateDraft(userId: string, prepare?: (draft: db.User) => Promise<void>) {
    return await this.userModel.holdSignKeysOf(
      userId,
      async () =>
        await this.transaction(async () => {
          const draft = await this.getPrepareUser(userId);
          await prepare?.(draft);
          await this.userModel.assertSignKeysFree(draft.id);
          const activated = await draft.set({ status: "active" }).save();
          await this.userModel.clearSignupEnd(activated.id);
          await this.summaryService.moveValue("prepareUser", "activeUser");
          return activated;
        }),
    );
  }
  async setLeaveInfo(userId: string, leaveInfo: db.LeaveInfo) {
    const user = await this.userModel.getUser(userId);
    return await user.set({ leaveInfo }).save();
  }
  //? The survey is written onto the removed row, so a removal a pre-remove hook refuses leaves no answer behind.
  async leave(userId: string, leaveInfo: db.LeaveInfo | null = null) {
    const user = await this.removeUser(userId);
    if (!leaveInfo) return user;
    try {
      await this.userModel.writeLeaveInfo(userId, leaveInfo);
    } catch (error) {
      this.logger.error(`Leave survey of removed user ${userId} was not saved: ${String(error)}`);
    }
    return user;
  }
  // The device leaves before the row does: a removed row is out of reach of the write that drops it.
  async leaveAndSignout(userId: string, leaveInfo: db.LeaveInfo | null = null, pushDeviceId: string | null = null) {
    await this.transaction(async () => {
      if (pushDeviceId) await this.userModel.subNotiDevice(userId, pushDeviceId);
      await this.leave(userId, leaveInfo);
    });
    return { jwt: "" };
  }
  async addUserRole(userId: string, role: cnst.UserRole["value"]) {
    const user = await this.userModel.getUser(userId);
    return await user.addRole(role).save();
  }
  async subUserRole(userId: string, role: cnst.UserRole["value"]) {
    const user = await this.userModel.getUser(userId);
    const demoted = await user.subRole(role).save();
    await this.userModel.revokeRefreshSessions(demoted.id);
    return demoted;
  }
  async getRestrictInfo(userId: string) {
    return await this.userModel.getRestrictInfo(userId);
  }
  async restrictUser(userId: string, reason: string, until?: Dayjs | null) {
    const user = await this.getUser(userId);
    const previousStatus = user.status;
    const restricted = await user.restrict(reason, until ?? dayjs().add(1, "year")).save();
    if (previousStatus !== "restricted")
      await this.summaryService.moveValue(summaryCounterOf[previousStatus], "restrictedUser");
    await this.userModel.revokeRefreshSessions(restricted.id);
    return restricted;
  }
  async releaseUser(userId: string) {
    const user = await this.getUser(userId);
    const released = await user.release().save();
    await this.userModel.clearRestrictInfo(userId);
    await this.summaryService.moveValue("restrictedUser", "activeUser");
    return released;
  }
  // Collected first and released after: releasing shrinks the very list being paged through.
  async releaseExpiredRestrictions() {
    const expiredIds: string[] = [];
    for (let skip = 0; ; skip += 100) {
      const userIds = await this.userModel.listIdsByStatuses(["restricted"], { skip, limit: 100, sort: "oldest" });
      for (const { id, restrictInfo } of await this.userModel.listRestrictInfos(userIds))
        if (!restrictInfo || dayjs(restrictInfo.until).isBefore(dayjs())) expiredIds.push(id);
      if (userIds.length < 100) break;
    }
    for (const userId of expiredIds)
      await this.releaseUser(userId).catch((error: unknown) => {
        this.logger.error(`The restriction of user ${userId} has ended and could not be lifted: ${String(error)}`);
      });
  }
  async setAccountId(userId: string, accountId: string) {
    const user = await this.getUser(userId);
    if (user.status === "prepare") await this.userModel.setAccountIdInPrepareUser(user.id, accountId);
    else await this.userModel.setAccountIdInActiveUser(user.id, accountId);
  }
  async setPassword(userId: string, password: string) {
    const user = await this.userModel.getUser(userId);
    const accountId = await this.userModel.getAccountId(user.id);
    if (user.status === "prepare") await this.userModel.setPasswordInPrepareUser(user.id, accountId, password);
    else {
      await this.userModel.setPasswordInActiveUser(user.id, password);
      await this.userModel.revokeRefreshSessions(user.id);
    }
  }
  async setPhone(userId: string, phone: string) {
    const user = await this.userModel.getUser(userId);
    if (user.status === "prepare") await this.userModel.setPhoneInPrepareUser(user.id, phone);
    else await this.userModel.setPhoneInActiveUser(user.id, phone);
  }
  async getAccessTokenByAdmin(userId: string) {
    const user = await this.userModel.getUser(userId);
    return await this._issueUserToken(user, undefined, undefined, { kind: "signinAs" });
  }
  async getEncourageInfo(userId: string) {
    return await this.userModel.getEncourageInfo(userId);
  }
  async setJourney(userId: string, journey: cnst.Journey["value"], journeyAt?: Dayjs) {
    const user = await this.getUser(userId);
    await this.userModel.setJourney(user.id, journey, journeyAt);
  }
  async setInquiry(userId: string, inquiry: cnst.Inquiry["value"], inquiryAt?: Dayjs) {
    const user = await this.getUser(userId);
    await this.userModel.setInquiry(user.id, inquiry, inquiryAt);
  }

  async setNicknameOfPrepareUser(userId: string, nickname: string) {
    const user = await this.getPrepareUser(userId);
    return await user.rename(nickname).save();
  }

  async setNameOfPrepareUser(userId: string, name: string) {
    const user = await this.getPrepareUser(userId);
    return await user.set({ name }).save();
  }
  async setAgreePoliciesOfPrepareUser(userId: string, agreePolicies: string[]) {
    const user = await this.getPrepareUser(userId);
    return await user.set({ agreePolicies }).save();
  }
  // Returns whether a row was written. The caller reports it, because a silent no-op is how a notification
  // preference ends up ignored with nothing to look at.
  async setNotiSettingOfUser(userId: string, notiSetting: cnst.NotiSetting["value"]) {
    const user = await this.getUser(userId);
    return await this.userModel.setNotiSetting(user.id, notiSetting);
  }
  async getNotiSettingOfUser(userId: string) {
    const notiInfo = await this.userModel.getNotiInfo(userId);
    return notiInfo?.setting ?? "normal";
  }
  async hasNotiDeviceTokenOfUser(userId: string, notiDeviceToken: string) {
    const notiInfo = await this.userModel.getNotiInfo(userId);
    return !!notiInfo?.deviceTokens.some(({ token }) => token === notiDeviceToken);
  }
  async listNotiInfosOfUsers(userIds: string[]) {
    return await this.userModel.listNotiInfos(userIds);
  }
  async listActiveUserIds({ skip, limit }: { skip: number; limit: number }) {
    return await this.userModel.listIdsByStatuses(["active"], { skip, limit, sort: "oldest" });
  }
  async addNotiDeviceTokenOfUser(userId: string, deviceToken: db.DeviceToken, account?: Account) {
    const user = await this.getUser(userId);
    const { selfSid, sid } = (account ?? {}) as AuthTokenMeta;
    return await this.userModel.addNotiDeviceToken(user.id, { ...deviceToken, sessionId: selfSid ?? sid });
  }
  async subNotiDeviceTokenOfUser(userId: string, notiDeviceToken: string) {
    const user = await this.getUser(userId);
    return await this.userModel.subNotiDeviceToken(user.id, notiDeviceToken);
  }
  async subNotiDeviceTokensOfUsers(tokensByUser: Map<string, string[]>) {
    await this.userModel.subNotiDeviceTokensOfUsers(tokensByUser);
  }
}
