import type { Me, Self } from "@libs/shared/common";
import {
  AccountMiddleware,
  type AuthTokenMeta,
  browserRefreshGraceMs,
  DepartedMembers,
  DesktopInbox,
  emitSecuritySignal,
  type HeldRefreshTokens,
  isAgentToken,
  type LeavePolicy,
  MemberPolicy,
  type RefreshSession,
  type RefreshSessionKind,
  RevokedSessions,
  type RotateRefreshSessionOptions,
  SelfSeen,
  SessionRenewal,
  SigninClient,
  type SignoutClaims,
  SignupToken,
  SsoProvider,
  WebSession,
} from "@libs/shared/srvkit";
import { type Dayjs, dayjs } from "akanjs/base";
import { isEmail } from "akanjs/common";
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

interface AccessLifetimeOption {
  accessTokenSeconds?: number;
}

//? A named kind means the request is not the device's (a CLI approved in a browser, an operator's "sign in as").
interface SessionIssueOption extends AccessLifetimeOption {
  kind?: RefreshSessionKind;
  isSignup?: boolean;
}

export class UserService extends serve(db.user, ({ use, service }) => ({
  adminService: service<srv.AdminService>(),
  fileService: service<srv.FileService>(),
  pushLogService: service<srv.PushLogService>(),
  securityService: service<srv.util.SecurityService>(),
  settingService: service<srv.SettingService>(),
  summaryService: service<srv.SummaryService>(),
  jwtSecret: use<string>(),
  signupPolicy: use<option.SignupPolicy>(),
  leavePolicy: use<LeavePolicy>(),
})) {
  private static expiresAtOf({ accessTokenSeconds }: AccessLifetimeOption) {
    return accessTokenSeconds ? dayjs().add(accessTokenSeconds, "second") : WebSession.accessTokenExpiresAt();
  }
  override onInit() {
    SessionRenewal.use(
      "user",
      async (refreshToken, jwt, device, attemptId) =>
        await this.refreshUserToken(refreshToken, await AccountMiddleware.sessionAccountOf(this.jwtSecret, jwt), {
          graceMs: browserRefreshGraceMs,
          attemptId,
          caller: device,
        }),
    );
    this.adminService.useSelfReader(async (userId) => await this.findSignableSelf(userId));
    this.userModel.useAfterCommit(async (work) => await this.afterCommit(work));
    SelfSeen.use(async (userId) => {
      await this.userModel.markSeen(userId);
      if (this.signupPolicy.oneAccountPerMailbox) await this.userModel.fillFoldedAccountId(userId);
    });
  }
  override onDestroy() {
    SelfSeen.use(null);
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
  async findSignableSelf(userId: string): Promise<Self | null> {
    const user = await this.getUser(userId).catch(() => null);
    const signable = user ? await this._assertSignable(user).catch(() => null) : null;
    return signable ? await this.makeSelf(signable) : null;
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
    { kind, isSignup, ...lifetime }: SessionIssueOption = {},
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
      { sid: session.id, jti: crypto.randomUUID(), expiresAt: UserService.expiresAtOf(lifetime) },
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
  //? An app that opens several sessions for one device (its hub's and each team's) overrides this to name them all.
  async sessionIdsHereOf({ self, selfSid, sid }: Account<SignoutClaims>): Promise<string[]> {
    const sessionId = selfSid ?? sid;
    return self && sessionId ? [sessionId] : [];
  }
  async revokeOtherSigninSessions(userId: string, kept: string | string[], pushDeviceId: string | null = null) {
    const keptIds = [kept].flat();
    const revokedIds = await this.userModel.revokeRefreshSessionsBut(
      userId,
      (session) => !!session.clientId || keptIds.includes(session.id),
    );
    await this.userModel.keepDeviceTokens(userId, (each) =>
      each.sessionId ? keptIds.includes(each.sessionId) : !!pushDeviceId && each.deviceId === pushDeviceId,
    );
    return revokedIds.length;
  }
  async refreshUserToken(
    refreshToken: string,
    account?: Account,
    {
      accessTokenSeconds,
      caller,
      ...rotation
    }: Pick<RotateRefreshSessionOptions, "graceMs" | "attemptId" | "reuseRevokes" | "device" | "caller"> &
      AccessLifetimeOption = {},
  ): Promise<db.util.AccessToken> {
    const nextRefreshToken = this.securityService.createRefreshToken();
    const session = await this.userModel.rotateRefreshSession(
      this.securityService.hashRefreshToken(refreshToken),
      nextRefreshToken.refreshTokenHash,
      nextRefreshToken.refreshTokenExpiresAt,
      {
        device: SigninClient.of(account),
        ...rotation,
        caller: SigninClient.merge(SigninClient.of(account), caller ?? rotation.device),
      },
    );
    const user = await this._assertSignable(await this.getUser(session.subjectId));
    const self = await this.makeSelf(user);
    const accessToken = await this.securityService.signAccessToken(
      { ...(await this._carryAdminIdentity(account)), self, selfSid: session.id },
      { sid: session.id, jti: crypto.randomUUID(), expiresAt: UserService.expiresAtOf({ accessTokenSeconds }) },
    );
    return { ...accessToken, refreshToken: nextRefreshToken.refreshToken };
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
  async purgeDepartures() {
    const { purgeAfterDays } = this.leavePolicy;
    if (purgeAfterDays === null) return;
    const departed = new DepartedMembers(this.userModel.User);
    const { emptiedNum, failures, keptPictures } = await departed.empty({
      fieldsNaming: async (fileIds) => await this.fileService.fieldsNaming(fileIds),
      erasePictures: async (fileIds, userId) => await this.erasePictures(fileIds, userId),
      revokeApple: async (userId, appleRefreshToken) => await this.revokeAppleSignin(userId, appleRefreshToken),
    });
    const leftBefore = dayjs().subtract(purgeAfterDays, "day");
    await this.pushLogService.purgeRemovedBefore(leftBefore);
    const purgedNum = await departed.purgeRemovedBefore(leftBefore);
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
        `${failures.length} members who left still have a picture, and the next run tries again; ${first.userId}: ${String(first.error)}`,
      );
  }
  private async erasePictures(fileIds: string[], userId: string) {
    const othersIds = await this.fileService.listIdsOfOthers(fileIds, userId);
    if (await this.fileService.eraseSomeUploadsOf(userId, fileIds))
      throw new Err("file.error.filesNotErased", { fileIds: fileIds.join(", ") });
    return othersIds;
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
    return await this.transaction(async () => {
      const user = await this.userModel.holdUser(userId);
      if (user.status !== "dormant") return user;
      await this.userModel.setJourney(user.id, "returned");
      const awake = await user.set({ status: "active" }).save();
      await this.summaryService.moveValue("dormantUser", "activeUser");
      return awake;
    });
  }
  // active → dormant.
  async dormantUser(userId: string) {
    return await this.transaction(async () => {
      const user = await this.userModel.holdUser(userId);
      if (user.status !== "active") return user;
      const dormant = await user.set({ status: "dormant" }).save();
      await this.summaryService.moveValue("activeUser", "dormantUser");
      return dormant;
    });
  }
  // One gate for every sign-in path. A restriction that ran out is lifted here as well as by the sweep.
  async _assertSignable(user: db.User) {
    if (user.status === "prepare") throw new Err("user.error.userNotActivated");
    if (user.status !== "restricted") return user;
    const { user: current, restrictInfo } = await this.releaseIfOver(user.id);
    if (!restrictInfo) return current;
    throw this._restrictedErr(restrictInfo.until ? dayjs(restrictInfo.until) : null, restrictInfo.reason);
  }
  //? The reason stays out: some apps keep it as an internal note. One that writes it for the member overrides this.
  _restrictedErr(until: Dayjs | null, _reason: string): Error {
    return until
      ? new Err("user.error.userRestricted", { until: until.format("YYYY-MM-DD HH:mm") })
      : new Err("user.error.userRestrictedIndefinitely");
  }
  // restricted → active, only while the restriction that stands now has run out: an admin may have just moved its end.
  private async releaseIfOver(userId: string) {
    return await this.transaction(async () => {
      const user = await this.userModel.holdUser(userId);
      if (user.status !== "restricted") return { user, restrictInfo: null };
      const restrictInfo = await this.userModel.getRestrictInfo(userId);
      if (restrictInfo && !cnst.RestrictInfo.isOver(restrictInfo)) return { user, restrictInfo };
      return { user: await this.releaseUser(userId), restrictInfo: null };
    });
  }

  async addBadgeCount(userId: string) {
    await this.userModel.addBadgeCount(userId);
    return await this.getUser(userId);
  }

  async subBadgeCount(userId: string) {
    await this.userModel.subBadgeCount(userId);
    return await this.getUser(userId);
  }

  //? An access token lives an hour and its session thirty days: past the hour only the refresh token names who signs out,
  //? and a session left alive lets a refresh already on its way sign them back in.
  async signingOut(account: Account<SignoutClaims>, refreshToken: string | null): Promise<Account<SignoutClaims>> {
    if (account.self || !refreshToken) return account;
    const session = await this.userModel.findRefreshSession(this.securityService.hashRefreshToken(refreshToken));
    if (session?.subject !== "user" || session.clientId) return account;
    return { ...account, self: { id: session.subjectId }, selfSid: session.id };
  }
  //? The device leaves with the session: a phone handed to the next person must not keep this account's pushes, also
  //? one installed before it kept a device id, whose token only its session names.
  async signoutUser(account: Account<SignoutClaims>, pushDeviceId: string | null = null) {
    if (!account.self) return { jwt: "" };
    const sessionId = account.selfSid ?? account.sid;
    await this.userModel.revokeRefreshSession(account.self.id, sessionId);
    await this.userModel.keepDeviceTokens(
      account.self.id,
      (each) => !(pushDeviceId && each.deviceId === pushDeviceId) && !(sessionId && each.sessionId === sessionId),
    );
    return { jwt: "" };
  }
  //* A browser may hold a member and an administrator, each on a session of its own: whoever signs out ends both.
  async signoutBoth(account: Account<SignoutClaims>, held: HeldRefreshTokens, pushDeviceId: string | null = null) {
    await this.signoutAdminBeside(account, held.admin);
    return await this.signoutUser(await this.signingOut(account, held.user), pushDeviceId);
  }
  async signoutAdminBeside(account: Account<SignoutClaims>, refreshToken: string | null) {
    await this.adminService.signoutAdmin(await this.adminService.signingOut(account, refreshToken));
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
      //? Asked again here: drafts opened side by side under several spellings each passed where the address was typed.
      if (accountId && !draft.verifies.some((verify) => (cnst.SsoType.values as readonly string[]).includes(verify)))
        await this.assertOneAccountPerMailbox(accountId);
      if (agreePolicies.length) draft.set({ agreePolicies });
    });
    return await this._issueUserToken(user, account, undefined, { isSignup: true });
  }
  async assertOneAccountPerMailbox(accountId: string) {
    if (!this.signupPolicy.oneAccountPerMailbox) return;
    if (await this.userModel.hasOtherSpellingOf(accountId)) throw new Err("user.error.accountIdInOtherSpelling");
  }
  async activateUserByAdmin(userId: string) {
    return await this.activateDraft(userId);
  }
  // An account may have taken the draft's id or number since the draft did, so both are looked up again here.
  private async activateDraft(userId: string, prepare?: (draft: db.User) => Promise<void>) {
    const activate = async () => {
      const draft = await this.getPrepareUser(userId);
      await prepare?.(draft);
      await this.userModel.assertSignKeysFree(draft.id);
      const activated = await draft.set({ status: "active" }).save();
      await this.userModel.clearSignupEnd(activated.id);
      await this.summaryService.moveValue("prepareUser", "activeUser");
      return activated;
    };
    return await this.userModel.holdSignKeysOf(userId, async () => await this.transaction(activate));
  }
  async setLeaveInfo(userId: string, leaveInfo: db.LeaveInfo) {
    const user = await this.userModel.getUser(userId);
    return await user.set({ leaveInfo }).save();
  }
  //? Set on first use: an app's composed service copies this class's methods, never its field initializers.
  private leavePreparers?: ((userId: string) => Promise<void>)[];
  //? A port for what must end before the person's own removal: a step may reach outside the database for seconds
  //? (another lib's repository teardown), so it runs ahead of the removal's transaction, never inside it.
  useLeavePreparer(prepare: (userId: string) => Promise<void>) {
    this.leavePreparers ??= [];
    this.leavePreparers.push(prepare);
  }
  private preparedLeaves?: Set<string>;
  private async prepareLeave(userId: string) {
    if (this.preparedLeaves?.has(userId)) return;
    for (const prepare of this.leavePreparers ?? []) await prepare(userId);
  }
  //? The survey is written onto the removed row, so a removal a pre-remove hook refuses leaves no answer behind.
  async leave(userId: string, leaveInfo: db.LeaveInfo | null = null) {
    await this.prepareLeave(userId);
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
    await this.prepareLeave(userId);
    this.preparedLeaves ??= new Set();
    this.preparedLeaves.add(userId);
    try {
      await this.transaction(async () => {
        if (pushDeviceId) await this.userModel.subNotiDevice(userId, pushDeviceId);
        await this.leave(userId, leaveInfo);
      });
    } finally {
      this.preparedLeaves.delete(userId);
    }
    return { jwt: "" };
  }
  async addUserRole(userId: string, role: cnst.UserRole["value"]) {
    return await this.userModel.holdRoles(userId, async () => {
      return await (await this.userModel.getUser(userId)).addRole(role).save();
    });
  }
  async subUserRole(userId: string, role: cnst.UserRole["value"]) {
    const demoted = await this.userModel.holdRoles(userId, async () => {
      return await (await this.userModel.getUser(userId)).subRole(role).save();
    });
    await this.userModel.revokeRefreshSessions(demoted.id);
    return demoted;
  }
  async getRestrictInfo(userId: string) {
    return await this.userModel.getRestrictInfo(userId);
  }
  async restrictUser(userId: string, reason: string, until?: Dayjs | null) {
    const restricted = await this.transaction(async () => {
      const user = await this.userModel.holdUser(userId);
      const previousStatus = user.status;
      const saved = await user.restrict(reason, until ?? null).save();
      if (previousStatus !== "restricted")
        await this.summaryService.moveValue(summaryCounterOf[previousStatus], "restrictedUser");
      return saved;
    });
    await this.userModel.revokeRefreshSessions(restricted.id);
    return restricted;
  }
  async releaseUser(userId: string) {
    return await this.transaction(async () => {
      const user = await this.userModel.holdUser(userId);
      const released = await user.release().save();
      await this.userModel.clearRestrictInfo(userId);
      await this.summaryService.moveValue("restrictedUser", "activeUser");
      return released;
    });
  }
  // Collected first and released after: releasing shrinks the very list being paged through.
  async releaseExpiredRestrictions() {
    const expiredIds: string[] = [];
    for (let skip = 0; ; skip += 100) {
      const userIds = await this.userModel.listIdsByStatuses(["restricted"], { skip, limit: 100, sort: "oldest" });
      for (const { id, restrictInfo } of await this.userModel.listRestrictInfos(userIds))
        if (!restrictInfo || cnst.RestrictInfo.isOver(restrictInfo)) expiredIds.push(id);
      if (userIds.length < 100) break;
    }
    for (const userId of expiredIds)
      await this.releaseIfOver(userId).catch((error: unknown) => {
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
    if (deviceToken.provider === "akan" && !DesktopInbox.isToken(deviceToken.token))
      throw new Err("user.error.desktopKeyNotHashed");
    return await this.userModel.addNotiDeviceToken(user.id, { ...deviceToken, sessionId: selfSid ?? sid });
  }
  async isDesktopOfUser(userId: string, token: string) {
    return await this.userModel.isDesktop(userId, token);
  }
  /** Whether this person may still act through that session, which a sign-out, a restriction or its age ends. */
  async isSignedInOn(userId: string, sessionId: string) {
    const sessions = await this.userModel.listRefreshSessions(userId);
    return sessions.some(({ id }) => id === sessionId) && !!(await this.findSignableSelf(userId));
  }
  get desktopInbox() {
    return this.userModel.desktopInbox;
  }
  async subNotiDeviceTokenOfUser(userId: string, notiDeviceToken: string) {
    const user = await this.getUser(userId);
    return await this.userModel.subNotiDeviceToken(user.id, notiDeviceToken);
  }
  async subNotiDeviceTokensOfUsers(tokensByUser: Map<string, string[]>) {
    await this.userModel.subNotiDeviceTokensOfUsers(tokensByUser);
  }
  /** Which of these people may be sent an advertisement; an app that records marketing consent narrows it. */
  async pickAdvertisable(userIds: string[]) {
    return userIds;
  }
}
