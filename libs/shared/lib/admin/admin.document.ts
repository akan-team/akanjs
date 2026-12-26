import {
  CacheLock,
  createRefreshSession,
  getRefreshSession,
  hashPassword,
  revokeRefreshSessionBySid,
  revokeRefreshSessions,
  rotateRefreshSession,
  type RotateRefreshSessionOptions,
  SignChallenge,
} from "@libs/shared/srvkit";
import { dayjs } from "akanjs/base";
import { by, documentQueryHelper, from, into, type SchemaOf } from "akanjs/document";
import * as cnst from "../cnst";
import { Err } from "../dict";

export class AdminFilter extends from(cnst.Admin, (filter) => ({
  query: {
    byAccountId: filter()
      .arg("accountId", String)
      .query((accountId) => ({ accountId })),
    bySearch: filter()
      .opt("text", String)
      .opt("roles", [cnst.AdminRole])
      .query((text, roles, q) =>
        q.all(text ? q.search(text, { prefix: true }) : {}, roles?.length ? { roles: q.oneOf(roles) } : {}),
      ),
  },
  sort: {},
})) {}
export class Admin extends by(cnst.Admin) {
  addRole(role: cnst.AdminRole["value"]) {
    if (!this.roles.includes(role)) this.roles = [...this.roles, role];
    return this;
  }
  subRole(role: cnst.AdminRole["value"]) {
    this.roles = this.roles.filter((r) => r !== role);
    return this;
  }
  setRoles(roles: cnst.AdminRole["value"][]) {
    this.roles = [...new Set(roles)];
    return this;
  }
  updateAccess() {
    this.lastLoginAt = dayjs();
    return this;
  }
}

export class AdminModel extends into(Admin, AdminFilter, cnst.admin, ({ byField }) => ({
  adminAccountIdLoader: byField("accountId"),
})) {
  private static readonly bcryptDigest = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

  static override _onSchema(schema: SchemaOf<AdminModel, Admin>) {
    // `isModified()` reports false on a create — the store hydrates the new row as its own original — so
    // guarding on it stored the root admin's password in cleartext, which `isPasswordMatch` then accepts through
    // its plaintext fallback. Hash anything that is not already a bcrypt digest instead; that covers both paths
    // and re-hashes a legacy cleartext row on its next save.
    schema.pre<Admin>("save", async function () {
      if (!this.password || AdminModel.bcryptDigest.test(this.password)) return;
      this.password = await hashPassword(this.password);
    });
    schema.index({ accountId: 1 });
  }
  //? No unique index on `accountId`: two rows an earlier version let in would refuse it, and the server its start.
  /** Runs `create` alone, so that of two that found no admin yet one makes it. */
  async holdSignup<T>(create: () => Promise<T>) {
    return await new CacheLock(this.adminCache, "adminSignupLock").hold(["admin"], create);
  }
  //? A save writes the roles whole, so a role taken away would come back with one given at the same moment.
  async holdRoles<T>(adminId: string, change: () => Promise<T>) {
    return await new CacheLock(this.adminCache, "adminRolesLock").hold([adminId], change);
  }
  //? The claim is not given back: it outlives the write that follows, so of two made at the same moment one is refused.
  //? A claim without its row is waited out, since that administrator may be gone or was never saved.
  async claimAccountId(accountId: string) {
    while (!(await this.existsByAccountId(accountId))) {
      const expireAt = dayjs().add(3, "second");
      if (await this.adminCache.setIfAbsent("adminAccountIdClaim", accountId, "claimed", { expireAt })) return;
      await Bun.sleep(100);
    }
    throw new Err("admin.error.accountIdAlreadyExists");
  }
  async hasAnotherAdmin(accountId: string) {
    const q = documentQueryHelper;
    const exists = await this.Admin.exists(q.all({ accountId: q.ne(accountId) }, q.missing("removedAt")));
    return !!exists;
  }
  async findAdminSecret(accountId: string) {
    const q = documentQueryHelper;
    const query = q.all({ accountId }, q.missing("removedAt"));
    if (!(await this.Admin.exists(query))) return null;
    const adminSecret = await this.Admin.pickOne(query, { roles: true, password: true });
    return adminSecret as { id: string; roles: cnst.AdminRole["value"][]; password?: string };
  }
  /** When the last account of this id was removed; `null` while one is there, or none ever was. */
  async removedAtOf(accountId: string) {
    const accounts = await this.Admin.find({ accountId }, { removedAt: true }, { withRemoved: true });
    const removedAts = accounts.map(({ removedAt }) => removedAt ?? null);
    if (removedAts.includes(null)) return null;
    return removedAts.reduce((last, at) => (!last || at?.isAfter(last) ? at : last), null);
  }
  get signChallenge() {
    return new SignChallenge(this.adminCache, "admin");
  }
  async createRefreshSession(
    adminId: string,
    refreshTokenHash: string,
    expiresAt: Date,
    userAgent?: string,
    clientId?: string,
    { resource }: { resource?: string } = {},
  ) {
    return await createRefreshSession(this.adminCache, {
      subject: "admin",
      subjectId: adminId,
      refreshTokenHash,
      expiresAt,
      userAgent,
      clientId,
      ...(resource ? { resource } : {}),
    });
  }
  async rotateRefreshSession(
    refreshTokenHash: string,
    nextRefreshTokenHash: string,
    nextExpiresAt: Date,
    options: Pick<RotateRefreshSessionOptions, "graceMs" | "attemptId" | "caller"> = {},
  ) {
    return await rotateRefreshSession(this.adminCache, refreshTokenHash, nextRefreshTokenHash, nextExpiresAt, options);
  }
  async findRefreshSession(refreshTokenHash: string) {
    return await getRefreshSession(this.adminCache, refreshTokenHash);
  }
  async revokeRefreshSession(adminId: string, sessionId?: string) {
    await revokeRefreshSessionBySid(this.adminCache, "admin", adminId, sessionId);
  }
  async revokeRefreshSessions(adminId: string) {
    await revokeRefreshSessions(this.adminCache, "admin", adminId);
  }
}
