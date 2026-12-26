import type { Me, Self } from "@libs/shared/common";
import {
  AccountMiddleware,
  type AdminAccess,
  adminAccessHook,
  adminRolePolicy,
  adminSsoPolicy,
  browserRefreshGraceMs,
  isAdminSsoTypeAllowed,
  isAgentToken,
  isBcryptHash,
  isPasswordMatch,
  RevokedSessions,
  type RotateRefreshSessionOptions,
  SessionRenewal,
  SignChallenge,
  SigninClient,
  type SignoutClaims,
  WebSession,
} from "@libs/shared/srvkit";
import { dayjs, getEnv } from "akanjs/base";
import type { Account } from "akanjs/fetch";
import { DatabaseAdaptorRole, InsightQuery, serve } from "akanjs/service";
import * as cnst from "../cnst";
import * as db from "../db";
import { Err } from "../dict";
import type * as option from "../option";
import type * as srv from "../srv";

type SelfReader = (userId: string) => Promise<Self | null>;

export class AdminService extends serve(db.admin, ({ use, service, memory, signal, plug }) => ({
  rootAdminInfo: use<option.AccountInfo | undefined>(),
  resetRootAdmin: use<boolean>(),
  jwtSecret: use<string>(),
  securityService: service<srv.util.SecurityService>(),
  database: plug(DatabaseAdaptorRole),
})) {
  //? Set by UserService at boot: it injects this service, so this one cannot inject it back.
  private readSelf?: SelfReader;
  override onInit() {
    SessionRenewal.use(
      "admin",
      async (refreshToken, jwt, device, attemptId) =>
        await this.refreshAdminToken(
          refreshToken,
          await AccountMiddleware.sessionAccountOf(this.jwtSecret, jwt),
          this.readSelf,
          { graceMs: browserRefreshGraceMs, attemptId, caller: device },
        ),
    );
  }
  useSelfReader(readSelf: SelfReader) {
    this.readSelf = readSelf;
  }
  override async _preCreate(data: db.AdminInput) {
    await this.adminModel.claimAccountId(data.accountId);
    return data;
  }
  override async _preUpdate(adminId: string, data: Partial<db.Admin>) {
    const { accountId } = data;
    if (accountId !== undefined && (await this.adminModel.getAdmin(adminId)).accountId !== accountId)
      await this.adminModel.claimAccountId(accountId);
    return data;
  }
  override async _postRemove(admin: db.Admin) {
    await this.adminModel.revokeRefreshSessions(admin.id);
    return admin;
  }
  static readonly minRootPasswordLength = 12;
  static isRootPasswordTooShort(operationMode: string, password: string) {
    return operationMode !== "local" && password.length < AdminService.minRootPasswordLength;
  }
  async initializeAdmin() {
    if (!this.rootAdminInfo) return;
    if (AdminService.isRootPasswordTooShort(getEnv().operationMode, this.rootAdminInfo.password))
      this.logger.error(
        `root admin password is shorter than ${AdminService.minRootPasswordLength} characters and should be rotated`,
      );
    const rootAdmin = await this.adminModel.findByAccountId(this.rootAdminInfo.accountId);
    if (!rootAdmin) {
      const created = await this.adminModel.createAdmin(this.rootAdminInfo);
      await created.set({ roles: ["admin", "superAdmin"] }).save();
      return;
    }
    if (!this.resetRootAdmin) return;
    await rootAdmin.set({ roles: ["admin", "superAdmin"] }).save();
    const storedPassword = (await this.adminModel.findAdminSecret(this.rootAdminInfo.accountId))?.password;
    if (!(await isPasswordMatch(this.rootAdminInfo.password, storedPassword || "")))
      await this.setPassword(rootAdmin.id, this.rootAdminInfo.password);
  }
  async getMe(adminId: string): Promise<Me> {
    return this._makeMe(await this.adminModel.getAdmin(adminId));
  }
  private _makeMe(admin: db.Admin): Me {
    return {
      id: admin.id,
      accountId: admin.accountId,
      roles: admin.roles,
      removedAt: admin.removedAt ?? null,
    };
  }
  async findMe(adminId: string): Promise<Me | null> {
    const admin = await this.adminModel.getAdmin(adminId).catch(() => null);
    return admin ? this._makeMe(admin) : null;
  }
  // The user identity a browser also holds rides along only while its own session is live; a restriction, a removal
  // and a password change all end that session.
  private async _carryUserIdentity(
    account?: Account,
    readSelf?: SelfReader,
  ): Promise<{ self?: Self; selfSid?: string }> {
    const { self, selfSid } = (account ?? {}) as { self?: Self; selfSid?: string };
    if (!self || !selfSid || isAgentToken(account) || (await RevokedSessions.has(selfSid))) return {};
    if (!readSelf) return { self, selfSid };
    const current = await readSelf(self.id);
    return current ? { self: current, selfSid } : {};
  }
  private async _issueAdminToken(admin: db.Admin, account?: Account, userAgent?: string): Promise<db.util.AccessToken> {
    const { refreshToken, refreshTokenHash, refreshTokenExpiresAt } = this.securityService.createRefreshToken();
    const session = await this.adminModel.createRefreshSession(
      admin.id,
      refreshTokenHash,
      refreshTokenExpiresAt,
      userAgent,
    );
    const me = this._makeMe(admin);
    const accessToken = await this.securityService.signAccessToken(
      { ...(await this._carryUserIdentity(account)), me, meSid: session.id },
      { sid: session.id, jti: crypto.randomUUID(), expiresAt: WebSession.accessTokenExpiresAt() },
    );
    return { ...accessToken, refreshToken };
  }
  async refreshAdminToken(
    refreshToken: string,
    account?: Account,
    readSelf: SelfReader = async () => null,
    { caller, ...rotation }: Pick<RotateRefreshSessionOptions, "graceMs" | "attemptId" | "caller"> = {},
  ) {
    const nextRefreshToken = this.securityService.createRefreshToken();
    const session = await this.adminModel.rotateRefreshSession(
      this.securityService.hashRefreshToken(refreshToken),
      nextRefreshToken.refreshTokenHash,
      nextRefreshToken.refreshTokenExpiresAt,
      { ...rotation, caller: SigninClient.merge(SigninClient.of(account), caller) },
    );
    const admin = await this.adminModel.getAdmin(session.subjectId);
    if (await this.isSigninClosed(admin.accountId)) {
      this.logger.warn(`Ended the sessions of admin ${admin.id}: the sign-in policy no longer admits the account`);
      await this.adminModel.revokeRefreshSessions(admin.id);
      throw new Err("shared.error.revokedRefreshToken");
    }
    const me = this._makeMe(admin);
    const accessToken = await this.securityService.signAccessToken(
      { ...(await this._carryUserIdentity(account, readSelf)), me, meSid: session.id },
      { sid: session.id, jti: crypto.randomUUID(), expiresAt: WebSession.accessTokenExpiresAt() },
    );
    return { ...accessToken, refreshToken: nextRefreshToken.refreshToken };
  }
  private async isSigninClosed(accountId: string) {
    const { canPasswordSignin, canSignin } = adminSsoPolicy();
    if (!canPasswordSignin || (await canPasswordSignin(accountId)) !== false) return false;
    if (!canSignin) return true;
    for (const ssoType of cnst.SsoType.values.filter(isAdminSsoTypeAllowed))
      if ((await canSignin(accountId, ssoType)) === true) return false;
    return true;
  }
  //? Security: signed to the expiry the caller's token already had, so an admin session's end buys the user no time, and
  //? never for an agent, whose token would come back without the marks that keep it off what only a person may do.
  async dropAdminIdentity(account?: Account, readSelf?: SelfReader) {
    const { exp } = (account ?? {}) as { exp?: number };
    const { self, selfSid } = await this._carryUserIdentity(account, readSelf);
    if (!self || !selfSid || !exp) return { jwt: "" };
    return await this.securityService.signAccessToken(
      { self, selfSid },
      { sid: selfSid, jti: crypto.randomUUID(), expiresAt: dayjs(exp * 1000) },
    );
  }
  async removedAtOf(accountId: string) {
    return await this.adminModel.removedAtOf(accountId);
  }
  async isAdminSystemInitialized() {
    return await this.adminModel.hasAnotherAdmin(this.rootAdminInfo?.accountId ?? "");
  }
  async createAdminWithInitialize(data: db.AdminInput) {
    return await this.adminModel.holdSignup(async () => {
      if (await this.isAdminSystemInitialized()) throw new Err("admin.error.adminSystemAlreadyInitialized");
      await this.adminModel.claimAccountId(data.accountId);
      const admin = await this.adminModel.createAdmin(data);
      return await admin.set({ roles: ["admin", "superAdmin"] }).save();
    });
  }
  async setPassword(adminId: string, password: string) {
    const admin = await this.adminModel.getAdmin(adminId);
    const updatedAdmin = await admin.set({ password }).save();
    await this.adminModel.revokeRefreshSessions(admin.id);
    return updatedAdmin;
  }
  async assertPassword(adminId: string, password: string | null) {
    const admin = await this.adminModel.getAdmin(adminId);
    const storedPassword = (await this.adminModel.findAdminSecret(admin.accountId))?.password;
    if (!password || !storedPassword || !(await isPasswordMatch(password, storedPassword)))
      throw new Err("admin.error.passwordNotMatched");
  }
  async signinAdmin(accountId: string, password: string, ip: string | null = null, account?: Account) {
    if ((await adminSsoPolicy().canPasswordSignin?.(accountId)) === false)
      throw new Err("admin.error.passwordSigninClosed");
    const challenge = this.adminModel.signChallenge;
    const signinTry = await challenge.takeSigninTry(accountId, ip);
    if (signinTry.lock) throw new Err("admin.error.tooManySigninAttempts");
    const adminSecret = await this.adminModel.findAdminSecret(accountId);
    const isMatched = await SignChallenge.isStoredPasswordMatch(password, adminSecret?.password);
    if (!adminSecret || !isMatched) {
      challenge.failSignin(signinTry);
      throw new Err("admin.error.invalidCredentials");
    }
    await challenge.clearSigninFailures(signinTry);
    const admin = await this.adminModel.getAdmin(adminSecret.id);
    if (!isBcryptHash(adminSecret.password ?? "")) await admin.set({ password }).save();
    void admin.updateAccess().save();
    this._notifyAccess({ accountId: admin.accountId, method: "password" });
    return await this._issueAdminToken(admin, account);
  }
  //? As `UserService.signingOut`: past the access token's hour only the refresh token names who signs out.
  async signingOut(account: Account<SignoutClaims>, refreshToken: string | null): Promise<Account<SignoutClaims>> {
    if (account.me || !refreshToken) return account;
    const session = await this.adminModel.findRefreshSession(this.securityService.hashRefreshToken(refreshToken));
    if (session?.subject !== "admin" || session.clientId) return account;
    return { ...account, me: { id: session.subjectId }, meSid: session.id };
  }
  async signoutAdmin(account: Account<SignoutClaims>) {
    if (!account.me) return { jwt: "" };
    await this.adminModel.revokeRefreshSession(account.me.id, account.meSid ?? account.sid);
    const admin = await this.adminModel.loadAdmin(account.me.id);
    if (!admin) return { jwt: "" };
    void admin.updateAccess().save();
    this._notifyAccess({ accountId: admin.accountId, method: "signout" });
    return { jwt: "" };
  }

  private _notifyAccess(access: AdminAccess) {
    const { onAccess } = adminAccessHook();
    if (!onAccess) return;
    void Promise.resolve()
      .then(() => onAccess(access))
      .catch((error: unknown) => this.logger.warn(`admin access hook failed - ${(error as Error).message}`));
  }
  /**
   * SSO 로그인. 있는 계정은 `canSignin` 이, 없는 계정은 `canSignup` 이 허용할 때만 들어온다(`setAdminSsoPolicy`).
   *
   * 허용하지 않으면 던진다 — 자동 가입이 기본이면 이 라이브러리를 쓰는 앱 전부가 구글 계정
   * 아무에게나 열린다. 새로 만든 관리자의 등급도 앱이 정한다: 비어 있으면 로그인만 되고 가드가 전부 막는다.
   */
  async ssoSigninAdmin(accountId: string, ssoType: cnst.SsoType["value"], account?: Account) {
    if (!isAdminSsoTypeAllowed(ssoType)) throw new Err("admin.error.adminSsoNotAllowed");
    const existing = await this.adminModel.findByAccountId(accountId);
    if (existing && !(await adminSsoPolicy().canSignin?.(accountId, ssoType)))
      throw new Err("admin.error.adminSsoNotAllowed");
    const admin = existing ?? (await this._signupSsoAdmin(accountId, ssoType));
    void admin.updateAccess().save();
    this._notifyAccess({ accountId: admin.accountId, method: "sso" });
    return await this._issueAdminToken(admin, account);
  }

  private async _signupSsoAdmin(accountId: string, ssoType: cnst.SsoType["value"]) {
    const policy = adminSsoPolicy();
    if (!(await policy.canSignup(accountId, ssoType))) throw new Err("admin.error.adminSsoNotAllowed");
    return await this.adminModel.holdSignup(async () => {
      const made = await this.adminModel.findByAccountId(accountId);
      if (made) return made;
      const admin = await this.adminModel.createAdmin({ accountId } as db.AdminInput);
      const roles = policy.roles ?? [];
      return roles.length ? await admin.set({ roles: roles as cnst.AdminRole["value"][] }).save() : admin;
    });
  }
  async runInsight(sql: string, limit?: number | null, me?: Me, ip: string | null = null) {
    if (me) await adminAccessHook().onSql?.({ adminId: me.id, accountId: me.accountId, sql, limit: limit ?? null, ip });
    return await new InsightQuery(this.database).run(sql, { limit: limit ?? undefined });
  }
  async addRole(adminId: string, role: cnst.AdminRole["value"]) {
    return await this.adminModel.holdRoles(adminId, async () => {
      return await (await this.adminModel.getAdmin(adminId)).addRole(role).save();
    });
  }
  // A demotion ends the admin's sessions: a token minted before it would otherwise keep the old roles for days.
  async subRole(adminId: string, role: cnst.AdminRole["value"]) {
    const demoted = await this.adminModel.holdRoles(adminId, async () => {
      return await (await this.adminModel.getAdmin(adminId)).subRole(role).save();
    });
    await this.adminModel.revokeRefreshSessions(demoted.id);
    return demoted;
  }
  async setRoles(adminId: string, roles: cnst.AdminRole["value"][], me: Me) {
    const { onChange } = adminRolePolicy();
    const change = async () => {
      const admin = await this.adminModel.getAdmin(adminId);
      const changes = [
        ...roles.filter((role) => !admin.roles.includes(role)).map((role) => ({ role, verb: "add" as const })),
        ...admin.roles.filter((role) => !roles.includes(role)).map((role) => ({ role, verb: "sub" as const })),
      ];
      if (changes.some(({ role }) => !this._canChangeRole(me.roles, role))) throw new Err("admin.error.notAllowed");
      if (!changes.length) return { admin, isDemoted: false };
      const updated = await admin.setRoles(roles).save();
      for (const { role, verb } of changes) await onChange?.({ actor: me.accountId, adminId, role, verb });
      return { admin: updated, isDemoted: changes.some(({ verb }) => verb === "sub") };
    };
    const { admin, isDemoted } = await this.adminModel.holdRoles(adminId, () => this.transaction(change));
    // Not `afterCommit`: it only logs a failed callback, and a demotion whose sessions survived must not answer success.
    if (isDemoted) await this.adminModel.revokeRefreshSessions(admin.id);
    return admin;
  }
  private _canChangeRole(myRoles: readonly string[], role: cnst.AdminRole["value"]) {
    const { canChange } = adminRolePolicy();
    if (canChange) return canChange(myRoles, role);
    const level = cnst.AdminRole.indexOf(role);
    return myRoles.some((myRole) => cnst.AdminRole.indexOf(myRole as cnst.AdminRole["value"]) >= level);
  }
}
