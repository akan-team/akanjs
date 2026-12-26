import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import type { UserService } from "@libs/shared/lib/user/user.service";
import * as userSpec from "@libs/shared/lib/user/user.signal.spec";
import { getApiPrefix } from "akanjs/base";
import { authTokenKey } from "akanjs/common";
import type { Account } from "akanjs/fetch";
import { getLiveService, sample } from "akanjs/test";
import type { AdminService } from "./admin.service";
import * as adminSpec from "./admin.signal.spec";

//? One address signs up more people here than a minute allows it.
process.env.AKAN_RATE_LIMIT = "off";

const decodeJwtPayload = <Payload>(jwt: string): Payload => {
  return JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString()) as Payload;
};

describe("Admin Signal", () => {
  describe("Admin Service", () => {
    let rootAdminAgent: adminSpec.AdminAgent, adminAgent: adminSpec.AdminAgent;
    beforeAll(async () => {});

    it("can register admin with initialize", async () => {
      rootAdminAgent = await adminSpec.getAdminAgentWithInitialize();
    });

    it("can create/update admin", async () => {
      // 1. Admin 생성
      adminAgent = await adminSpec.getAdminAgentFromSuperAdmin(rootAdminAgent);

      // 2. Admin 변경
      adminAgent.adminInput.accountId = sample.email();
      await rootAdminAgent.fetch.updateAdmin(adminAgent.admin.id, adminAgent.adminInput);
      adminAgent.admin = await rootAdminAgent.fetch.admin(adminAgent.admin.id);
      expect(adminAgent.admin.accountId).toEqual(adminAgent.adminInput.accountId);

      // 3. Admin 권한부여 — a demotion ends the admin's sessions, so the old refresh token is refused
      adminAgent.admin = await rootAdminAgent.fetch.subAdminRole(adminAgent.admin.id, "admin");
      expect(adminAgent.admin.roles).not.toContain("admin");
      await expect(adminAgent.fetch.refreshAdminJwt(adminAgent.accessToken.refreshToken)).rejects.toThrow();
      adminAgent.admin = await rootAdminAgent.fetch.addAdminRole(adminAgent.admin.id, "admin");
      expect(adminAgent.admin.roles).toContain("admin");
      adminAgent.accessToken = await adminAgent.fetch.signinAdmin(adminAgent.adminInput.accountId, adminAgent.password);
      adminAgent.fetch = adminAgent.fetch.clone({ jwt: adminAgent.accessToken.jwt }) as typeof adminAgent.fetch;
    });

    it("sets an admin's roles in one call, only within the caller's level, and a demotion ends the sessions", async () => {
      const target = await adminSpec.getPlainAdminAgent(rootAdminAgent);
      const granted = await rootAdminAgent.fetch.setAdminRoles(target.admin.id, ["manager", "admin", "manager"]);
      expect([...granted.roles].sort()).toEqual(["admin", "manager"]);
      await expect(target.fetch.setAdminRoles(target.admin.id, ["superAdmin"])).rejects.toThrow();

      const accessToken = await target.fetch.signinAdmin(target.adminInput.accountId, target.password);
      const targetFetch = target.fetch.clone({ jwt: accessToken.jwt }) as typeof target.fetch;
      const other = await adminSpec.getPlainAdminAgent(rootAdminAgent);
      await expect(targetFetch.setAdminRoles(other.admin.id, ["superAdmin"])).rejects.toThrow();
      await expect(targetFetch.setAdminRoles(rootAdminAgent.admin.id, ["admin"])).rejects.toThrow();
      expect((await rootAdminAgent.fetch.admin(rootAdminAgent.admin.id)).roles).toContain("superAdmin");
      expect((await targetFetch.setAdminRoles(other.admin.id, ["manager"])).roles).toEqual(["manager"]);

      await rootAdminAgent.fetch.setAdminRoles(target.admin.id, ["admin", "manager"]);
      const refreshed = await targetFetch.refreshAdminJwt(accessToken.refreshToken);
      const demoted = await rootAdminAgent.fetch.setAdminRoles(target.admin.id, ["manager"]);
      expect(demoted.roles).toEqual(["manager"]);
      await expect(targetFetch.refreshAdminJwt(refreshed.refreshToken)).rejects.toThrow();
    });

    it("keeps a role taken away when another one is given at the same moment, of an admin and of a user", async () => {
      const { admin } = await adminSpec.getAdminAgentFromSuperAdmin(rootAdminAgent);
      const { user } = await userSpec.getUserAgentWithPassword();
      const { adminModel } = getLiveService<AdminService>("admin");
      const { userModel } = getLiveService<UserService>("user");
      const [readAdmin, readUser] = [adminModel.getAdmin.bind(adminModel), userModel.getUser.bind(userModel)];
      const late = async <T>(row: Promise<T>) => {
        await Promise.all([row, Bun.sleep(20)]);
        return await row;
      };
      const spies = [
        spyOn(adminModel, "getAdmin").mockImplementation((id) => late(readAdmin(id))),
        spyOn(userModel, "getUser").mockImplementation((id) => late(readUser(id))),
      ];
      const { addAdminRole, subAdminRole, addUserRole, subUserRole, user: readBack } = rootAdminAgent.fetch;
      await Promise.all([subAdminRole(admin.id, "admin"), addAdminRole(admin.id, "viewer")]);
      await Promise.all([subUserRole(user.id, "user"), addUserRole(user.id, "business")]);
      for (const spy of spies) spy.mockRestore();
      expect((await readAdmin(admin.id)).roles.toSorted()).toEqual(["superAdmin", "viewer"]);
      expect((await readBack(user.id)).roles).toEqual(["business"]);
    });

    it("answers an unknown account and a wrong password with the same key", async () => {
      await expect(adminAgent.fetch.signinAdmin(sample.email(), adminAgent.password)).rejects.toThrow(
        /invalidCredentials/,
      );
      await expect(
        adminAgent.fetch.signinAdmin(adminAgent.adminInput.accountId, sample.string({ length: 12 })),
      ).rejects.toThrow(/invalidCredentials/);
    });

    it("refuses a password shorter than the model's minlength and keeps the old one", async () => {
      const target = await adminSpec.getAdminAgentFromSuperAdmin(rootAdminAgent);
      await expect(rootAdminAgent.fetch.setAdminPassword(target.admin.id, "1234567")).rejects.toThrow(
        /passwordTooShort/,
      );
      await expect(target.fetch.setAdminPassword(target.admin.id, "1234567", target.password)).rejects.toThrow(
        /passwordTooShort/,
      );
      expect((await target.fetch.signinAdmin(target.adminInput.accountId, target.password)).jwt).toBeTruthy();
      expect(await rootAdminAgent.fetch.setAdminPassword(target.admin.id, "12345678")).toBe(true);
    });

    it("asks for the current password when an admin changes their own", async () => {
      const target = await adminSpec.getAdminAgentFromSuperAdmin(rootAdminAgent);
      const nextPassword = sample.string({ length: 12 });
      await expect(target.fetch.setAdminPassword(target.admin.id, nextPassword, null)).rejects.toThrow(
        /passwordNotMatched/,
      );
      await expect(
        target.fetch.setAdminPassword(target.admin.id, nextPassword, sample.string({ length: 12 })),
      ).rejects.toThrow(/passwordNotMatched/);
      expect(await target.fetch.setAdminPassword(target.admin.id, nextPassword, target.password)).toBe(true);
      expect((await target.fetch.signinAdmin(target.adminInput.accountId, nextPassword)).jwt).toBeTruthy();
    });

    it("finds an admin to mention by any word of the account id, and by its start", async () => {
      const { accountId } = adminAgent.admin;
      const [localPart = "", domain = ""] = accountId.split("@");
      const mentioned = async (text: string) =>
        (await rootAdminAgent.fetch.adminListInMention(text, 0, 50, "relevance")).map((admin) => admin.id);
      expect(await mentioned(accountId)).toContain(adminAgent.admin.id);
      expect(await mentioned(localPart)).toContain(adminAgent.admin.id);
      expect(await mentioned(domain.split(".")[0] ?? "")).toContain(adminAgent.admin.id);
      expect(await mentioned(localPart.slice(0, Math.max(1, localPart.length - 1)))).toContain(adminAgent.admin.id);
      expect(await mentioned("zzqqxxnomatch")).not.toContain(adminAgent.admin.id);
    });

    it("can signout admin", async () => {
      // 1. Admin 로그인
      const decodedAdminJwt = decodeJwtPayload<
        (Account<{ me?: { id: string } }> & { exp?: number; tokenType?: string }) | null
      >(adminAgent.accessToken.jwt);
      expect(decodedAdminJwt?.me).toBeTruthy();
      expect(decodedAdminJwt?.exp).toBeTruthy();
      expect(decodedAdminJwt?.tokenType).toBe("access");
      expect(adminAgent.accessToken.refreshToken).toBeTruthy();

      // 2. Admin JWT 갱신
      const refreshedToken = await adminAgent.fetch.refreshAdminJwt(adminAgent.accessToken.refreshToken);
      expect(refreshedToken.jwt).toBeTruthy();
      expect(refreshedToken.refreshToken).toBeTruthy();
      expect(refreshedToken.refreshToken).not.toBe(adminAgent.accessToken.refreshToken);

      // 3. Admin 로그아웃: the signed-out session's access token stops carrying the admin at once
      const refreshedFetch = adminAgent.fetch.clone({ jwt: refreshedToken.jwt }) as typeof adminAgent.fetch;
      const { jwt: updatedAdminJwt } = await refreshedFetch.signoutAdmin();
      expect(updatedAdminJwt).toBe("");
      expect(await refreshedFetch.me()).toBeNull();
      await expect(refreshedFetch.refreshAdminJwt(refreshedToken.refreshToken)).rejects.toThrow();
      await expect(adminAgent.fetch.refreshAdminJwt(adminAgent.accessToken.refreshToken)).rejects.toThrow();
    });

    it("signs out an admin with no role, whose session then ends, and answers a caller already signed out", async () => {
      const plain = await adminSpec.getPlainAdminAgent(rootAdminAgent);
      expect((await plain.fetch.signoutAdmin()).jwt).toBe("");
      expect(await plain.fetch.me()).toBeNull();
      await expect(plain.fetch.refreshAdminJwt(plain.accessToken.refreshToken)).rejects.toThrow();
      expect((await plain.fetch.signoutAdmin()).jwt).toBe("");
    });

    it("keeps the member signed in when the console is entered by password beside it", async () => {
      const member = await userSpec.getUserAgentWithPassword();
      const plain = await adminSpec.getPlainAdminAgent(rootAdminAgent);
      const { jwt } = await member.fetch.signinAdmin(plain.adminInput.accountId, plain.password);
      const { me, self } = decodeJwtPayload<{ me?: { id: string }; self?: { id: string } }>(jwt);
      expect([me?.id, self?.id]).toEqual([plain.admin.id, member.user.id]);
    });

    it("gives an address to one admin: made twice, taken in an update or asked for twice at the same moment", async () => {
      const { fetch } = rootAdminAgent;
      const taken = /accountIdAlreadyExists/;
      const holder = await fetch.createAdmin({ accountId: sample.email() });
      const other = await fetch.createAdmin({ accountId: sample.email() });
      const { accountId } = holder;
      await expect(fetch.createAdmin({ accountId })).rejects.toThrow(taken);
      await expect(fetch.updateAdmin(other.id, { accountId })).rejects.toThrow(taken);
      expect((await fetch.admin(other.id)).accountId).toBe(other.accountId);
      for (let time = 0; time < 2; time++)
        expect((await fetch.updateAdmin(holder.id, { accountId })).id).toBe(holder.id);

      const contested = sample.email();
      const answers = await Promise.allSettled(
        [1, 2].map(async () => await fetch.createAdmin({ accountId: contested })),
      );
      expect(answers.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    });

    it("gives the address of an admin just removed to the next one, at once", async () => {
      const { fetch } = rootAdminAgent;
      const { id, accountId } = await fetch.createAdmin({ accountId: sample.email() });
      await fetch.removeAdmin(id);
      expect((await fetch.createAdmin({ accountId })).accountId).toBe(accountId);
    }, 10_000);

    it("takes only the admin out of a browser whose admin session ended, and leaves its user signed in", async () => {
      const { adminRefreshTokenKey } = await import("@libs/shared/srvkit");
      const operator = await adminSpec.getAdminAgentFromSuperAdmin(rootAdminAgent);
      const { user, fetch: userFetch } = await userSpec.getUserAgentWithPassword();
      const both = await userFetch.refreshAdminJwt(operator.accessToken.refreshToken);
      type Claims = { exp: number; self?: { id: string }; me?: { id: string } };
      const held = decodeJwtPayload<Claims>(both.jwt);
      expect(held).toMatchObject({ self: { id: user.id }, me: { id: operator.admin.id } });

      const ended = await globalThis.fetch(
        `http://localhost:${process.env.PORT}${getApiPrefix()}/admin/refreshAdminJwt`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: `${authTokenKey()}=${both.jwt}; ${adminRefreshTokenKey()}=${crypto.randomUUID()}`,
          },
          body: JSON.stringify({ refreshToken: null }),
        },
      );
      expect(ended.ok).toBe(true);
      const cookies = ended.headers.getSetCookie();
      const sessionCookie = cookies.find((cookie) => cookie.startsWith(`${authTokenKey()}=`)) ?? "";
      const jwt = sessionCookie.slice(authTokenKey().length + 1).split(";")[0] ?? "";
      const left = decodeJwtPayload<Claims>(jwt);
      expect(left).toMatchObject({ self: { id: user.id }, exp: held.exp });
      expect(left.me).toBeUndefined();
      const leftFetch = userFetch.clone({ jwt }) as typeof userFetch;
      expect((await leftFetch.getSelf())?.id).toBe(user.id);
      expect(await leftFetch.me()).toBeNull();
      expect(cookies.find((cookie) => cookie.startsWith(`${adminRefreshTokenKey()}=`))).toContain("Max-Age=0");
    });

    it("runs a read-only statement for a superAdmin, and refuses anyone else", async () => {
      const { rows, columns, truncated } = await rootAdminAgent.fetch.runAdminSql(
        `SELECT COUNT(*) AS total FROM "admin"`,
        null,
      );
      expect(columns).toEqual(["total"]);
      expect((rows[0] as { total: number }).total).toBeGreaterThan(0);
      expect(truncated).toBe(false);

      const plainAgent = await adminSpec.getPlainAdminAgent(rootAdminAgent);
      await expect(plainAgent.fetch.runAdminSql(`SELECT 1 AS one`, null)).rejects.toThrow();
    });

    it("cannot reach a secret field through SQL, and cannot write", async () => {
      // `password` is `field.secret` on this very model, and it lives in `_doc` like every non-base field.
      await expect(rootAdminAgent.fetch.runAdminSql(`SELECT _doc FROM "admin"`, null)).rejects.toThrow();
      await expect(
        rootAdminAgent.fetch.runAdminSql(`SELECT json_extract(_doc, '$.password') AS leaked FROM "admin"`, null),
      ).rejects.toThrow();
      // `SELECT *` names no column, so the row filter rather than the statement check is what drops it.
      const { columns } = await rootAdminAgent.fetch.runAdminSql(`SELECT * FROM "admin"`, null);
      expect(columns).not.toContain("_doc");
      expect(columns).toContain("id");

      await expect(rootAdminAgent.fetch.runAdminSql(`DELETE FROM "admin"`, null)).rejects.toThrow();
      await expect(rootAdminAgent.fetch.runAdminSql(`SELECT 1; DROP TABLE "admin"`, null)).rejects.toThrow();
      const { rows } = await rootAdminAgent.fetch.runAdminSql(`SELECT COUNT(*) AS total FROM "admin"`, null);
      expect((rows[0] as { total: number }).total).toBeGreaterThan(0);
    });

    it("caps the rows it returns and says when it did", async () => {
      const { rows, truncated } = await rootAdminAgent.fetch.runAdminSql(`SELECT "id" FROM "admin"`, 1);
      expect(rows).toHaveLength(1);
      expect(truncated).toBe(true);
    });

    it("can remove admin", async () => {
      // 1. Admin 삭제
      adminAgent.admin = await rootAdminAgent.fetch.removeAdmin(adminAgent.admin.id);
      expect(adminAgent.admin.removedAt).toBeTruthy();

      // 2. Admin 로그인 불가
      await expect(
        adminAgent.fetch.signinAdmin(adminAgent.adminInput.accountId, adminAgent.password),
      ).rejects.toThrow();
    });
  });
});
