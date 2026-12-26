import { foldAccountId, isDialable, phoneSpellingsOf, spellAccountId, spellPhone } from "@libs/shared/common";
import {
  AccountIdHolders,
  CacheLock,
  createRefreshSession,
  DesktopInbox,
  getRefreshSession,
  hashPassword,
  listRefreshSessions,
  type RefreshSession,
  revokeRefreshSessionBySid,
  revokeRefreshSessions,
  revokeRefreshSessionsBut,
  rotateRefreshSession,
  type RotateRefreshSessionOptions,
  SelfSeen,
  SignChallenge,
  SignCode,
  type SigninDevice,
  type SignupCandidate,
} from "@libs/shared/srvkit";
import { randomString } from "@libs/util/common";
import { hashToken } from "@libs/util/srvkit";
import { type Dayjs, dayjs } from "akanjs/base";
import { isEmail, plainFieldsOf } from "akanjs/common";
import { by, documentQueryHelper, from, into, type SchemaOf } from "akanjs/document";

import * as cnst from "../cnst";
import type * as db from "../db";
import { Err } from "../dict";

export class UserFilter extends from(cnst.User, (filter) => ({
  query: {
    byStatuses: filter()
      .opt("statuses", [cnst.UserStatus])
      .query((statuses, q) => (statuses?.length ? { status: q.oneOf(statuses) } : {})),
    byNickname: filter()
      .arg("nickname", String)
      .opt("status", cnst.UserStatus)
      .query((nickname, status) => ({ nickname, ...(status ? { status } : {}) })),
    byAccountId: filter()
      .arg("accountId", String)
      .opt("statuses", [cnst.UserStatus])
      .query((accountId, statuses, q) => {
        return {
          accountId,
          ...(statuses?.length ? { status: q.oneOf(statuses) } : {}),
        };
      }),
    byMailbox: filter()
      .arg("accountId", String)
      .opt("statuses", [cnst.UserStatus])
      .query((accountId, statuses, q) =>
        q.all(AccountIdHolders.ofMailbox(accountId), statuses?.length ? { status: q.oneOf(statuses) } : null),
      ),
    byPhone: filter()
      .arg("phone", String)
      .opt("statuses", [cnst.UserStatus])
      .query((phone, statuses, q) => ({
        phone: q.oneOf(phoneSpellingsOf(phone)),
        ...(statuses?.length ? { status: q.oneOf(statuses) } : {}),
      })),
    byLoginAt: filter()
      .opt("from", Date)
      .opt("to", Date)
      .opt("statuses", [cnst.UserStatus])
      .query((from, to, statuses, q) => {
        const lastLoginAtQuery =
          from && to
            ? { lastLoginAt: q.between(from.toDate(), to.toDate()) }
            : from
              ? { lastLoginAt: q.gte(from.toDate()) }
              : to
                ? { lastLoginAt: q.lte(to.toDate()) }
                : {};
        return { ...lastLoginAtQuery, ...(statuses?.length ? { status: q.oneOf(statuses) } : {}) };
      }),
  },
  sort: {
    latestLoginAt: { lastLoginAt: -1 },
  },
})) {}

export class User extends by(cnst.User) {
  //? Must equal the `maxlength` of `nickname` on cnst.UserInput.
  static readonly nicknameMaxLength = 20;
  static assertNickname(nickname: string) {
    const trimmed = nickname.trim();
    if (!trimmed || trimmed.length > User.nicknameMaxLength)
      throw new Err("user.error.invalidNicknameLength", { max: User.nicknameMaxLength });
  }
  rename(nickname: string) {
    User.assertNickname(nickname);
    this.nickname = nickname.trim();
    return this;
  }
  addRole(role: cnst.UserRole["value"]) {
    if (!this.roles.includes(role)) this.roles = [...this.roles, role];
    return this;
  }
  subRole(role: cnst.UserRole["value"]) {
    this.roles = this.roles.filter((r) => r !== role);
    return this;
  }
  // active or dormant → restricted until `until`, or until released without one; restricting again moves the end.
  restrict(reason: string, until: Dayjs | null) {
    if (this.status === "prepare") throw new Err("user.error.userNotActive");
    this.status = "restricted";
    //? A plain object: the document copies own properties, and a scalar instance keeps its Date in a prototype accessor.
    this.restrictInfo = { reason, until } as unknown as User["restrictInfo"];
    return this;
  }
  // restricted → active.
  release() {
    if (this.status !== "restricted") throw new Err("user.error.userNotRestricted");
    this.status = "active";
    this.restrictInfo = undefined;
    return this;
  }
}

export class UserModel extends into(User, UserFilter, cnst.user, () => ({})) {
  static readonly maxDeviceTokens = 20;
  private afterCommit?: (work: () => Promise<void>) => Promise<void>;
  static override _onSchema(schema: SchemaOf<UserModel, User>) {
    //? `createdAt` follows the field because the finders sort by it; without it SQLite walks every member instead.
    schema.index({ removedAt: 1, phone: 1, createdAt: 1 }, { name: "user_phone" });
    schema.index({ removedAt: 1, accountId: 1, createdAt: 1 }, { name: "user_accountId_createdAt" });
    schema.index({ createdAt: 1 }, { name: "user_accountId_capitals", where: AccountIdHolders.capitalInside });
    schema.index({ removedAt: 1, nickname: 1, status: 1, createdAt: 1 }, { name: "user_nickname_createdAt" });
    schema.index({ removedAt: 1, status: 1, createdAt: 1 }, { name: "user_status_createdAt" });
    schema.index({ removedAt: 1, lastLoginAt: -1 }, { name: "user_lastLoginAt" });
    schema.pre<User>("save", function (next) {
      if (this.isModified("images")) this.imageNum = this.images.length;
    });
  }
  // Not a change of the row: `updatedAt` stays, and another server that saw the person a moment ago has it already.
  async markSeen(userId: string) {
    const [now, quietSince] = [dayjs(), dayjs().subtract(SelfSeen.quietMs)];
    const isDue = { id: userId, lastLoginAt: documentQueryHelper.lt(quietSince.toDate()) };
    await this.User.updateOne(isDue, { lastLoginAt: now }, { touch: false });
  }
  //? A save writes the roles whole, so a role taken away would come back with one given at the same moment.
  async holdRoles<T>(userId: string, change: () => Promise<T>) {
    return await new CacheLock(this.userCache, "userRolesLock").hold([userId], change);
  }
  async addBadgeCount(userId: string) {
    await this.User.updateOne({ id: userId }, ({ inc }) => ({ badgeCount: inc(1) }));
  }
  async subBadgeCount(userId: string) {
    const counted = { id: userId, badgeCount: documentQueryHelper.gt(0) };
    await this.User.updateOne(counted, ({ inc }) => ({ badgeCount: inc(-1) }));
  }
  async getActiveUser(userId: string) {
    const user = await this.User.pickById(userId);
    if (user.status !== "active") throw new Err("user.error.userNotActive");
    return user;
  }
  async getPrepareUser(userId: string) {
    const user = await this.User.pickById(userId);
    if (user.status !== "prepare") throw new Err("user.error.userNotPrepare");
    return user;
  }
  //? Postgres keeps other writers off a row only once this transaction wrote it: read alone, it can still change.
  async holdUser(userId: string) {
    await this.User.updateOne({ id: userId }, {}, { touch: false });
    return await this.getUser(userId);
  }
  // A draft that was activated or removed since is not resumed, so a new sign-up starts instead.
  async findPrepareUser(userId: string) {
    const user = await this.User.findById(userId);
    return user?.status === "prepare" ? user : null;
  }
  async createPrepareUser() {
    return await this.createUser({ nickname: "", images: [] });
  }
  async keepSignupUntil(userId: string, signupEndsAt: Dayjs) {
    await this.User.updateOne({ id: userId, status: "prepare" }, { signupEndsAt }, { touch: false });
  }
  async clearSignupEnd(userId: string) {
    await this.User.updateOne({ id: userId }, ({ unset }) => ({ signupEndsAt: unset() }));
  }
  //? Anything entered may wait for an administrator, whatever its token: only a draft never written to since it was opened
  //? goes. The id, the number and the nickname can land in the millisecond it was made in.
  async purgeEmptySignupsEndedBefore(at: Dayjs) {
    const q = documentQueryHelper;
    const ended = q.all(
      { status: "prepare", signupEndsAt: q.lt(at.toDate()), nickname: "" },
      q.empty("accountId"),
      q.empty("phone"),
      q.raw('"updatedAt" = "createdAt"'),
    );
    const liveNum = await this.User.count(ended);
    await this.User.purgeMany(ended);
    return liveNum;
  }
  //? A desktop closed before the transaction ends would come back at once, as its token is still there to read.
  useAfterCommit(afterCommit: (work: () => Promise<void>) => Promise<void>) {
    this.afterCommit = afterCommit;
  }
  get accountIdHolders() {
    return new AccountIdHolders(this.User);
  }
  get signChallenge() {
    return new SignChallenge(this.userCache);
  }
  get desktopInbox() {
    return new DesktopInbox(this.userCache);
  }
  signCodeOf(serverSecret: string) {
    return new SignCode(this.userCache, serverSecret);
  }
  async assertResignable(key: string, resignupDays: number) {
    await this.signChallenge.assertResignable(key, resignupDays);
  }
  async writeLeaveInfo(userId: string, leaveInfo: db.LeaveInfo) {
    await this.User.updateById(userId, { leaveInfo: plainFieldsOf(leaveInfo) }, { withRemoved: true });
  }
  async signupCandidateOf(userId: string): Promise<SignupCandidate> {
    const draft = await this.User.pickById(userId, { accountId: true, phone: true, verifies: true });
    const { accountId = null, phone = null } = draft as { accountId?: string | null; phone?: string | null };
    return { accountId, phone, ssoType: cnst.SsoType.values.find((type) => draft.verifies.includes(type)) ?? null };
  }
  async setAppleRefreshToken(userId: string, appleRefreshToken: string) {
    await this.User.updateById(userId, { appleRefreshToken });
  }
  async findAppleRefreshToken(userId: string) {
    const stored = (await this.User.findById(userId, { appleRefreshToken: true }, { withRemoved: true })) as {
      appleRefreshToken?: string;
    } | null;
    return stored?.appleRefreshToken ?? null;
  }
  async forgetAppleRefreshToken(userId: string) {
    await this.User.updateById(userId, ({ unset }) => ({ appleRefreshToken: unset() }), { withRemoved: true });
  }
  async getLeaveKeys(userId: string) {
    const { accountId, phone } = ((await this.User.findById(
      userId,
      { accountId: true, phone: true },
      { withRemoved: true },
    )) ?? {}) as {
      accountId?: string;
      phone?: string;
    };
    return [accountId, phone && spellPhone(phone)].filter((key): key is string => !!key);
  }
  async createRefreshSession(
    userId: string,
    refreshTokenHash: string,
    expiresAt: Date,
    userAgent?: string,
    clientId?: string,
    { kind, network, resource }: Pick<SigninDevice, "kind" | "network"> & { resource?: string } = {},
  ) {
    return await createRefreshSession(this.userCache, {
      subject: "user",
      subjectId: userId,
      refreshTokenHash,
      expiresAt,
      userAgent,
      clientId,
      kind,
      network,
      resource,
    });
  }
  async listRefreshSessions(userId: string) {
    return await listRefreshSessions(this.userCache, "user", userId);
  }
  async rotateRefreshSession(
    refreshTokenHash: string,
    nextRefreshTokenHash: string,
    nextExpiresAt: Date,
    options: Pick<RotateRefreshSessionOptions, "graceMs" | "attemptId" | "reuseRevokes" | "device" | "caller"> = {},
  ) {
    try {
      return await rotateRefreshSession(this.userCache, refreshTokenHash, nextRefreshTokenHash, nextExpiresAt, options);
    } catch (error) {
      //? A token used twice signs the account out inside the rotation, past the methods below.
      if ((error as Error).message !== "shared.error.refreshTokenReuseDetected") throw error;
      const session = await this.findRefreshSession(refreshTokenHash);
      if (session?.subject === "user") await this.dropSignedOutDesktops(session.subjectId);
      throw error;
    }
  }
  async findRefreshSession(refreshTokenHash: string) {
    return await getRefreshSession(this.userCache, refreshTokenHash);
  }
  async revokeRefreshSession(userId: string, sessionId?: string) {
    await revokeRefreshSessionBySid(this.userCache, "user", userId, sessionId);
    await this.dropSignedOutDesktops(userId);
  }
  async revokeRefreshSessions(userId: string) {
    await revokeRefreshSessions(this.userCache, "user", userId);
    await this.dropSignedOutDesktops(userId);
  }
  async revokeRefreshSessionsBut(userId: string, isKept: (session: RefreshSession) => boolean) {
    const revokedIds = await revokeRefreshSessionsBut(this.userCache, "user", userId, isKept);
    await this.dropSignedOutDesktops(userId);
    return revokedIds;
  }
  async getAccountId<Throw extends boolean = true>(
    userId: string,
    throwError: Throw = true as Throw,
  ): Promise<Throw extends true ? string : string | null> {
    const accountId = (await this.User.pickById(userId, { accountId: true })).accountId;
    if (!accountId && throwError) throw new Err("user.error.noAccountId");
    return accountId as Throw extends true ? string : string | null;
  }
  //? No unique index: a draft may hold what an account has, and rows stored before could refuse to be indexed.
  private async holdSignKeys<T>(
    accountId: string | null | undefined,
    phone: string | null | undefined,
    fn: () => Promise<T>,
  ) {
    const keys = [accountId, accountId && `mailbox:${foldAccountId(accountId)}`, phone && spellPhone(phone)];
    const held = keys.filter((key): key is string => !!key);
    return await new CacheLock(this.userCache, "signKeyLock").hold(held, fn);
  }
  /** Runs `activate` with the draft's id and number held, so of two drafts with one of them a single one activates. */
  async holdSignKeysOf<T>(userId: string, activate: () => Promise<T>) {
    const { accountId, phone } = await this.signKeysOf(userId);
    return await this.holdSignKeys(accountId, phone, activate);
  }
  private async signKeysOf(userId: string) {
    return (await this.User.pickById(userId, { accountId: true, phone: true })) as {
      accountId?: string;
      phone?: string;
    };
  }
  async assertSignKeysFree(userId: string) {
    const { accountId, phone } = await this.signKeysOf(userId);
    if (accountId && (await this.accountIdHolders.exists(accountId)))
      throw new Err("user.error.accountIdAlreadyExists");
    if (phone && (await this.existsByPhone(phone, ["active", "dormant", "restricted"])))
      throw new Err("user.error.phoneAlreadyExists");
  }
  // Drafts and removed rows are left out, as in the accountId check: a stale draft must not hold a mailbox forever.
  async hasOtherSpellingOf(accountId: string) {
    const q = documentQueryHelper;
    return !!(await this.User.exists({
      foldedAccountId: foldAccountId(accountId),
      accountId: q.ne(spellAccountId(accountId)),
      status: q.oneOf(["active", "dormant", "restricted"]),
    }));
  }
  // The write names the accountId it read: a row whose id moved or was erased meanwhile must not get the old one back.
  async fillFoldedAccountId(userId: string) {
    const { accountId, foldedAccountId } = (await this.User.pickById(userId, {
      accountId: true,
      foldedAccountId: true,
    })) as { accountId?: string | null; foldedAccountId?: string | null };
    if (!accountId || foldedAccountId) return;
    await this.User.updateOne({ id: userId, accountId }, { foldedAccountId: foldAccountId(accountId) });
  }
  async setAccountIdInPrepareUser(userId: string, typedId: string, resignupDays = 0) {
    const accountId = spellAccountId(typedId);
    if (await this.accountIdHolders.exists(accountId)) throw new Err("user.error.accountIdAlreadyExists");
    await this.signChallenge.assertResignable(accountId, resignupDays);
    return await this.claimAccountId(userId, accountId, await this.verifiesKeptOnAccountId(userId, accountId));
  }
  // Verifies other than phone and wallet vouch for the accountId they were earned under, so a new id drops them.
  private async verifiesKeptOnAccountId(userId: string, accountId: string) {
    const user = (await this.User.pickById(userId, { accountId: true, verifies: true })) as Pick<User, "verifies"> & {
      accountId?: string | null;
    };
    if (user.accountId === accountId) return user.verifies;
    return user.verifies.filter((verify) => verify === "phone" || verify === "wallet");
  }
  // An email proof vouches for the address it was earned under, so another address starts without one.
  async setAccountIdInActiveUser(userId: string, typedId: string) {
    const accountId = spellAccountId(typedId);
    return await this.holdSignKeys(accountId, null, async () => await this.moveAccountId(userId, accountId));
  }
  private async moveAccountId(userId: string, accountId: string) {
    if (await this.accountIdHolders.isTakenFor(userId, accountId)) throw new Err("user.error.accountIdAlreadyExists");
    const { accountId: storedId, verifies } = (await this.User.pickById(userId, {
      accountId: true,
      verifies: true,
    })) as Pick<User, "verifies"> & { accountId?: string | null };
    const isSameMailbox = !!storedId && spellAccountId(storedId) === accountId;
    return await this.claimAccountId(
      userId,
      accountId,
      isSameMailbox ? verifies : verifies.filter((verify) => !cnst.Verify.isEmailProof(verify)),
    );
  }
  // The id leaves every draft that typed it, taking a verify earned under it along when one is named.
  private async claimAccountId(
    userId: string,
    accountId: string,
    verifies: cnst.Verify["value"][],
    droppedVerify?: cnst.Verify["value"],
    dropsPassword = false,
  ) {
    await this.User.updateMany({ accountId, status: "prepare" }, ({ unset, pull }) =>
      droppedVerify
        ? { accountId: unset(), foldedAccountId: unset(), verifies: pull(droppedVerify) }
        : { accountId: unset(), foldedAccountId: unset() },
    );
    const foldedAccountId = foldAccountId(accountId);
    const { modifiedCount } = await this.User.updateOne({ id: userId }, ({ unset }) =>
      dropsPassword
        ? { accountId, foldedAccountId, verifies, password: unset() }
        : { accountId, foldedAccountId, verifies },
    );
    return !!modifiedCount;
  }
  async setPasswordInPrepareUser(userId: string, accountId: string, password: string) {
    SignChallenge.assertPassword(password);
    const { accountId: existingAccountId } = await this.User.pickById(userId, { accountId: true });
    if (!existingAccountId) throw new Err("user.error.noAccountIdInUser");
    if (spellAccountId(existingAccountId) !== spellAccountId(accountId)) throw new Err("user.error.invalidAccountId");
    return await this.setPasswordInActiveUser(userId, password);
  }
  async setPasswordInActiveUser(userId: string, password: string) {
    SignChallenge.assertPassword(password);
    return await this.storePassword(userId, password);
  }
  async storePassword(userId: string, password: string) {
    const hashedPassword = await hashPassword(password);
    const { modifiedCount } = await this.User.updateOne({ id: userId }, ({ addToSet }) => ({
      password: hashedPassword,
      verifies: addToSet("password"),
    }));
    return !!modifiedCount;
  }
  async verifyEmailInPrepareUser(userId: string, accountId: string) {
    const { modifiedCount } = await this.User.updateOne({ id: userId, accountId }, ({ addToSet }) => ({
      verifies: addToSet("email"),
    }));
    return !!modifiedCount;
  }
  //? The accountId is proven the way sign-up proves it; any other address, or one the accountId just moved off, is
  //? listed beside it and never signs in.
  async addVerifiedEmail(userId: string, email: string) {
    const accountId = await this.getAccountId(userId, false);
    if (accountId?.trim().toLowerCase() === email && (await this.verifyEmailInPrepareUser(userId, accountId))) return;
    const { modifiedCount } = await this.User.updateOne({ id: userId }, ({ addToSet }) => ({
      verifiedEmails: addToSet(email),
    }));
    if (!modifiedCount) throw new Err("user.error.emailVerifyNotSaved");
  }
  async removeVerifiedEmail(userId: string, email: string) {
    if (!(await this.getVerifiedEmails(userId)).includes(email)) throw new Err("user.error.verifiedEmailNotFound");
    await this.User.updateOne({ id: userId }, ({ pull }) => ({ verifiedEmails: pull(email) }));
  }
  async getVerifiedEmails(userId: string) {
    const { verifiedEmails } = (await this.User.pickById(userId, { verifiedEmails: true })) as {
      verifiedEmails?: string[] | null;
    };
    return verifiedEmails ?? [];
  }
  static assertDialable(phone: string) {
    if (!isDialable(phone)) throw new Err("user.error.invalidPhoneNumber");
  }
  async setPhoneInPrepareUser(userId: string, phone: string, resignupDays = 0) {
    UserModel.assertDialable(phone);
    const userExists = await this.existsByPhone(phone, ["active", "dormant", "restricted"]);
    if (userExists) throw new Err("user.error.phoneAlreadyExists");
    await this.signChallenge.assertResignable(spellPhone(phone), resignupDays);
    const { modifiedCount } = await this.User.updateOne({ id: userId }, { phone: spellPhone(phone) });
    return !!modifiedCount;
  }
  async verifyPhoneInPrepareUser(userId: string, phone: string) {
    const userExists = await this.existsByPhone(phone, ["active", "dormant", "restricted"]);
    if (userExists) throw new Err("user.error.phoneAlreadyExists");

    const auth = (await this.User.pickById(userId, { phone: true })) as { phone?: string };
    if (spellPhone(auth.phone ?? "") !== spellPhone(phone)) throw new Err("user.error.invalidPhoneNumber");
    return await this.claimVerifiedPhone(userId, phone);
  }
  async setPhoneInActiveUser(userId: string, phone: string) {
    UserModel.assertDialable(phone);
    const auth = (await this.User.pickById(userId, { phone: true })) as { phone?: string };
    if (spellPhone(auth.phone ?? "") === spellPhone(phone)) throw new Err("user.error.phoneNumberUnchanged");
    return await this.holdSignKeys(null, phone, async () => {
      const userExists = await this.existsByPhone(phone, ["active", "dormant", "restricted"]);
      if (userExists) throw new Err("user.error.phoneAlreadyExists");
      return await this.claimVerifiedPhone(userId, phone);
    });
  }
  // The number leaves every draft that typed it, so only the account that proved it carries the phone verify.
  private async claimVerifiedPhone(userId: string, phone: string) {
    const drafts = { phone: documentQueryHelper.oneOf(phoneSpellingsOf(phone)), status: "prepare" } as const;
    await this.User.updateMany(drafts, ({ unset, pull }) => ({
      phone: unset(),
      verifies: pull("phone"),
    }));
    const { modifiedCount } = await this.User.updateOne({ id: userId }, ({ addToSet }) => ({
      phone: spellPhone(phone),
      verifies: addToSet("phone"),
    }));
    return !!modifiedCount;
  }

  async setSsoInPrepareUser(userId: string, givenId: string, ssoType: cnst.SsoType["value"], resignupDays = 0) {
    const accountId = spellAccountId(givenId);
    if (await this.accountIdHolders.exists(accountId)) throw new Err("user.error.accountIdAlreadyExists");
    await this.signChallenge.assertResignable(accountId, resignupDays);
    const verifies = await this.verifiesKeptOnAccountId(userId, accountId);
    //? Whoever opened the draft may have typed its password; the provider vouches for the person signing in, not for that.
    return await this.claimAccountId(
      userId,
      accountId,
      [...verifies.filter((verify) => verify !== ssoType && verify !== "password"), ssoType],
      ssoType,
      true,
    );
  }
  // A provider whose identifier for an account changed: the row moves onto the new id once, only if it signed up with
  // that provider and holds an address the provider verified for the account. Answers the row it refused, if any.
  async renameSsoAccountId(
    legacyAccountId: string,
    accountId: string,
    ssoType: cnst.SsoType["value"],
    providerEmails: string[],
  ): Promise<{ renamed: boolean; unprovenUserId?: string }> {
    if (await this.existsByAccountId(accountId)) return { renamed: false };
    const legacy = (await this.findByAccountId(legacyAccountId, ["active", "dormant", "restricted"], {
      select: { accountId: true, verifies: true, verifiedEmails: true },
    })) as Pick<User, "id" | "verifies" | "verifiedEmails"> | null;
    if (!legacy?.verifies.includes(ssoType)) return { renamed: false };
    const storedEmails = [legacyAccountId, ...(legacy.verifiedEmails ?? [])].filter((email) => isEmail(email));
    if (!providerEmails.some((email) => storedEmails.some((stored) => stored.toLowerCase() === email.toLowerCase())))
      return { renamed: false, unprovenUserId: legacy.id };
    // The provider that renamed the id still vouches for it; an email proof earned under the old id does not.
    const verifies = legacy.verifies.filter((verify) => verify === ssoType || !cnst.Verify.isEmailProof(verify));
    return await this.holdSignKeys(accountId, null, async () => {
      if (await this.existsByAccountId(accountId)) return { renamed: false };
      const { modifiedCount } = await this.User.updateOne(
        { id: legacy.id },
        { accountId, foldedAccountId: foldAccountId(accountId), verifies },
      );
      return { renamed: !!modifiedCount };
    });
  }
  /**
   * `notiInfo` is written whole, never through a dotted path. A dotted write lands in a JSON object that may
   * not exist — the field carried no default until now, so every row predating it stores nothing — and it
   * reports a modified row anyway, because the search triggers on this table inflate `modifiedCount`. That
   * combination is why a registered device token was silently never stored.
   */
  // Two devices registering at once would each write back the list it read; a short per-user lock serializes them.
  private get notiInfoLock() {
    return new CacheLock(this.userCache, "notiInfoLock");
  }
  //? `pauseUntil` is a prototype accessor on a hydrated scalar, which a spread alone would drop.
  private static wholeNotiInfo(notiInfo: db.NotiInfo | undefined, patch: Partial<db.NotiInfo>) {
    return { ...plainFieldsOf(notiInfo ?? new cnst.NotiInfo()), ...patch };
  }
  private async writeNotiInfo(userId: string, patch: Partial<db.NotiInfo>) {
    const before = await this.getNotiInfo(userId);
    const notiInfo = UserModel.wholeNotiInfo(before, patch);
    await this.User.updateOne({ id: userId }, { notiInfo });
    await this.closeLostDesktops(userId, before?.deviceTokens, notiInfo.deviceTokens);
    const written = await this.getNotiInfo(userId);
    return !!written;
  }
  private static desktopTokensOf(deviceTokens: db.DeviceToken[] = []) {
    return deviceTokens.filter(({ provider }) => provider === "akan").map(({ token }) => token);
  }
  private async closeLostDesktops(userId: string, before?: db.DeviceToken[], after?: db.DeviceToken[]) {
    const kept = new Set(UserModel.desktopTokensOf(after));
    const lostTokens = UserModel.desktopTokensOf(before).filter((token) => !kept.has(token));
    if (!lostTokens.length) return;
    const close = async () => await this.desktopInbox.close(userId, lostTokens);
    await (this.afterCommit ? this.afterCommit(close) : close());
  }
  //? A phone's app takes its own token off, but a desktop's connection lives on the sign-in and ends with it, also when
  //? the account was removed or restricted by somebody else.
  private async dropSignedOutDesktops(userId: string) {
    const stored = (await this.User.findById(userId, { notiInfo: true, removedAt: true }, { withRemoved: true })) as {
      notiInfo?: db.NotiInfo;
      removedAt?: unknown;
    } | null;
    const { deviceTokens = [] } = UserModel.withRoutableTokens(stored?.notiInfo) ?? {};
    const desktops = deviceTokens.filter(({ provider }) => provider === "akan");
    if (!desktops.length) return;
    const liveIds = new Set((await this.listRefreshSessions(userId)).map(({ id }) => id));
    const signedOut = desktops.filter(({ sessionId }) => !sessionId || !liveIds.has(sessionId));
    if (stored?.removedAt) await this.closeLostDesktops(userId, signedOut);
    else if (signedOut.length)
      await this.keepDeviceTokens(userId, ({ token }) => !signedOut.some((each) => each.token === token));
  }
  async isDesktop(userId: string, token: string) {
    const user = (await this.User.findById(userId, { status: true, notiInfo: true })) as {
      status: cnst.UserStatus["value"];
      notiInfo?: db.NotiInfo;
    } | null;
    if (!user || user.status === "restricted") return false;
    const { deviceTokens = [] } = UserModel.withRoutableTokens(user.notiInfo) ?? {};
    const desktop = deviceTokens.find(
      (each) => each.provider === "akan" && DesktopInbox.isSameToken(each.token, token),
    );
    //? A session that ran out signs nobody out, so nothing took the token off.
    return !!desktop && (await this.listRefreshSessions(userId)).some(({ id }) => id === desktop.sessionId);
  }
  async setNotiSetting(userId: string, notiSetting: cnst.NotiSetting["value"]) {
    return await this.notiInfoLock.hold(
      [userId],
      async () => await this.writeNotiInfo(userId, { setting: notiSetting }),
    );
  }
  // The same token, or a new token from the same installation, replaces the entry it had, and the account that held it
  // before lets it go: a device tells one person's news to whoever holds it now.
  async addNotiDeviceToken(userId: string, deviceToken: db.DeviceToken) {
    const { token, provider, platform, deviceId, sessionId, draws } = deviceToken;
    const isWritten = await this.notiInfoLock.hold([userId], async () => {
      const notiInfo = await this.getNotiInfo(userId);
      const others = (notiInfo?.deviceTokens ?? []).filter(
        (each) => each.token !== token && !(deviceId && each.deviceId === deviceId),
      );
      const registered: db.DeviceToken = { token, provider, platform, deviceId, sessionId, draws, updatedAt: dayjs() };
      const deviceTokens = [...others, registered].slice(-UserModel.maxDeviceTokens);
      return await this.writeNotiInfo(userId, { deviceTokens });
    });
    await this.takeDeviceTokenOffOthers(userId, token);
    if (provider !== "akan") return isWritten;
    //? A sign-out that ran meanwhile found no token to drop yet, so the session is asked for once more.
    await this.dropSignedOutDesktops(userId);
    return await this.isDesktop(userId, token);
  }
  //? Every visit registers again, so the last holder is remembered and the whole table read only when it was another.
  private async takeDeviceTokenOffOthers(userId: string, token: string) {
    const key = hashToken(token);
    if ((await this.userCache.get<string>("deviceTokenHolder", key)) === userId) return;
    const q = documentQueryHelper;
    const found = (await this.User.find(
      { id: q.ne(userId), "notiInfo.deviceTokens": q.contains(JSON.stringify(token)) },
      { notiInfo: true },
    ).limit(UserModel.maxDeviceTokens)) as unknown as { id: string; notiInfo?: db.NotiInfo }[];
    const holders = found.filter(({ notiInfo }) => notiInfo?.deviceTokens?.some((each) => each?.token === token));
    await this.subNotiDeviceTokensOfUsers(new Map(holders.map(({ id }) => [id, [token]])));
    await this.userCache.set("deviceTokenHolder", key, userId, { expireAt: dayjs().add(90, "day") });
  }
  async keepDeviceTokens(userId: string, keep: (deviceToken: db.DeviceToken) => boolean) {
    return await this.notiInfoLock.hold([userId], async () => {
      const notiInfo = await this.getNotiInfo(userId);
      return await this.writeNotiInfo(userId, { deviceTokens: (notiInfo?.deviceTokens ?? []).filter(keep) });
    });
  }
  async subNotiDeviceToken(userId: string, token: string) {
    return await this.keepDeviceTokens(userId, (each) => each.token !== token);
  }
  async subNotiDevice(userId: string, deviceId: string) {
    return await this.keepDeviceTokens(userId, (each) => each.deviceId !== deviceId);
  }
  // Every owner's dead tokens leave in one read and one write, under the per-user locks a registration takes.
  async subNotiDeviceTokensOfUsers(tokensByUser: Map<string, string[]>) {
    const userIds = [...tokensByUser.keys()];
    if (!userIds.length) return;
    await this.notiInfoLock.hold(userIds, async () => {
      const notiInfos = await this.listNotiInfos(userIds);
      const keptOf = (id: string, notiInfo: db.NotiInfo | undefined) =>
        (notiInfo?.deviceTokens ?? []).filter((each) => !tokensByUser.get(id)?.includes(each.token));
      const operations = notiInfos.map(({ id, notiInfo }) => {
        const deviceTokens = keptOf(id, notiInfo);
        return {
          updateOne: { filter: { id }, update: { notiInfo: UserModel.wholeNotiInfo(notiInfo, { deviceTokens }) } },
        };
      });
      await this.User.bulkWrite(operations);
      for (const { id, notiInfo } of notiInfos)
        await this.closeLostDesktops(id, notiInfo?.deviceTokens, keptOf(id, notiInfo));
    });
  }
  //? Rows written before tokens carried a provider hold bare strings, which no sender can route. They are dropped
  //? here, and the next write stores the list without them; the device registers again on its next visit.
  static withRoutableTokens(notiInfo: db.NotiInfo | undefined) {
    if (!notiInfo) return notiInfo;
    notiInfo.deviceTokens = (notiInfo.deviceTokens ?? []).filter(
      (each) => typeof each?.token === "string" && !!each.token,
    );
    return notiInfo;
  }
  // `notiInfo` is a secret field, so every read of it names itself explicitly — it carries the device tokens
  // and must never ride along in an ordinary user response.
  async getNotiInfo(userId: string) {
    const { notiInfo } = (await this.User.pickById(userId, { notiInfo: true })) as { notiInfo?: db.NotiInfo };
    return UserModel.withRoutableTokens(notiInfo);
  }
  async listNotiInfos(userIds: string[]) {
    if (!userIds.length) return [];
    const users = (await this.User.find({ id: { oneOf: userIds } }, { notiInfo: true })) as unknown as {
      id: string;
      notiInfo?: db.NotiInfo;
    }[];
    return users.map(({ id, notiInfo }) => ({ id, notiInfo: UserModel.withRoutableTokens(notiInfo) }));
  }
  async getRestrictInfo(userId: string) {
    const { restrictInfo } = (await this.User.pickById(userId, { restrictInfo: true })) as {
      restrictInfo?: db.RestrictInfo;
    };
    return restrictInfo;
  }
  async listRestrictInfos(userIds: string[]) {
    if (!userIds.length) return [];
    return (await this.User.find({ id: { oneOf: userIds } }, { restrictInfo: true })) as unknown as {
      id: string;
      restrictInfo?: db.RestrictInfo;
    }[];
  }
  async clearRestrictInfo(userId: string) {
    const { modifiedCount } = await this.User.updateOne({ id: userId }, ({ unset }) => ({ restrictInfo: unset() }));
    return !!modifiedCount;
  }
  async makeUniqueNickname(seed: string, fallback = "user") {
    const base = (seed.split("@")[0] ?? "").replace(/\s+/gu, " ").trim().slice(0, User.nicknameMaxLength) || fallback;
    for (let count = 0; count < 100; count++) {
      const suffix = count ? String(count) : "";
      const nickname = `${base.slice(0, User.nicknameMaxLength - suffix.length)}${suffix}`;
      if (!(await this.findIdByNickname(nickname, "active"))) return nickname;
    }
    return `${base.slice(0, User.nicknameMaxLength - 6)}${randomString(6)}`;
  }
  async getEncourageInfo(userId: string) {
    const { encourageInfo } = (await this.User.pickById(userId, { encourageInfo: true })) as {
      encourageInfo: db.EncourageInfo;
    };
    return encourageInfo;
  }
  async setJourney(userId: string, journey: cnst.Journey["value"], journeyAt = dayjs()) {
    const { modifiedCount } = await this.User.updateOne(
      { id: userId },
      { "encourageInfo.journey": journey, "encourageInfo.journeyAt": journeyAt.toDate() },
    );
    return !!modifiedCount;
  }
  async setInquiry(userId: string, inquiry: cnst.Inquiry["value"], inquiryAt = dayjs()) {
    const { modifiedCount } = await this.User.updateOne(
      { id: userId },
      { "encourageInfo.inquiry": inquiry, "encourageInfo.inquiryAt": inquiryAt.toDate() },
    );
    return !!modifiedCount;
  }
}
