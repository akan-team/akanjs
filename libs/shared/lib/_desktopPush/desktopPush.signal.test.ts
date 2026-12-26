import { afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as adminSpec from "@libs/shared/lib/admin/admin.signal.spec";
import * as userSpec from "@libs/shared/lib/user/user.signal.spec";
import { DesktopInbox } from "@libs/shared/srvkit";
import { createOpaqueToken, hashToken } from "@libs/util/srvkit";
import { dayjs } from "akanjs/base";
import { Logger } from "akanjs/common";
import { getLiveService, until } from "akanjs/test";

import type { NotificationService } from "../notification/notification.service";
import type { UserService } from "../user/user.service";
import { TestDesktop } from "./desktopPush.signal.spec";

const revoked = { code: 4401, reason: "credential revoked" };

describe("Desktop push", () => {
  let adminAgent: adminSpec.AdminAgent;
  let notificationService: NotificationService;
  let userService: UserService;
  const opened: TestDesktop[] = [];

  beforeAll(async () => {
    adminAgent = await adminSpec.getAdminAgentWithInitialize();
    notificationService = getLiveService<NotificationService>("notification");
    userService = getLiveService<UserService>("user");
  });

  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (desktop) => await desktop.leave()));
  });

  const desktopOf = async (agent: userSpec.UserAgent) => {
    const desktop = new TestDesktop(agent.user.id);
    opened.push(desktop);
    expect(await agent.fetch.addNotiDeviceTokenOfSelf(desktop.deviceToken)).toBe(true);
    return desktop;
  };
  const setup = async () => {
    const agent = await userSpec.getUserAgentWithPassword();
    return { agent, desktop: await desktopOf(agent) };
  };
  const push = async (userId: string, title: string, rest: Record<string, unknown> = {}) =>
    await notificationService.push([userId], { title, content: "body", level: "notice", isRecorded: false, ...rest });
  const waitingOf = async ({ userId, token }: TestDesktop) => await userService.desktopInbox.list(userId, token);

  describe("Sending", () => {
    it("gives one person's phone and desktop one message each", async () => {
      const { agent, desktop } = await setup();
      const phone = { token: `phone-${agent.user.id}`, provider: "apns", platform: "ios", updatedAt: dayjs() } as const;
      await agent.fetch.addNotiDeviceTokenOfSelf(phone);
      await desktop.comeBack();
      const { pushNotificationServer } = notificationService;
      const toPhones = spyOn(pushNotificationServer, "sendEach");
      const outcome = await push(agent.user.id, "New order", {
        content: "Table 4",
        url: "/order/4",
        tag: "order-4",
        badge: 2,
      });
      const phoneCalls = toPhones.mock.calls.map(([targets]) => targets);
      toPhones.mockRestore();
      expect(phoneCalls).toMatchObject([[{ token: phone.token, provider: "apns" }]]);
      expect(outcome).toMatchObject({ targetUserIds: [agent.user.id], tokenNum: 2, successCount: 2, prunedTokens: [] });
      await until(() => desktop.shown.length === 1);
      expect(desktop.shown).toMatchObject([
        { title: "New order", body: "Table 4", url: "/order/4", tag: "order-4", badge: 2 },
      ]);
      expect(desktop.shown[0]?.messageId).toBeTruthy();
    });

    it("counts the badge for a desktop as for an iPhone, and sends the number alone when it changes", async () => {
      const { agent, desktop } = await setup();
      await desktop.comeBack();
      notificationService.useBadgeCounter(async (userIds) => new Map(userIds.map((id) => [id, 7])));
      await push(agent.user.id, "Unread");
      notificationService.useBadgeCounter(async (userIds) => new Map(userIds.map((id) => [id, 0])));
      expect(await notificationService.syncBadgeOfUser(agent.user.id)).toBe(0);
      notificationService.useBadgeCounter(null);
      await until(() => desktop.shown.length === 2);
      expect(desktop.shown.map(({ title, badge }) => ({ title: title ?? null, badge }))).toEqual([
        { title: "Unread", badge: 7 },
        { title: null, badge: 0 },
      ]);
    });

    it("gives a desktop a push with buttons without them, whatever its token says it draws", async () => {
      const { agent, desktop } = await setup();
      await agent.fetch.addNotiDeviceTokenOfSelf({ ...desktop.deviceToken, draws: ["buttons:chat"] });
      await desktop.comeBack();
      const outcome = await push(agent.user.id, "Mina", { url: "/chat/1", tag: "chat-1", buttons: "chat" });
      expect(outcome).toMatchObject({ tokenNum: 1, successCount: 1 });
      await until(() => desktop.shown.length === 1);
      expect(desktop.shown).toMatchObject([{ title: "Mina", body: "body", url: "/chat/1", tag: "chat-1" }]);
      expect(desktop.shown[0]).not.toHaveProperty("buttons");
    });

    it("sends nothing to a desktop whose owner turned notifications off", async () => {
      const { agent, desktop } = await setup();
      await agent.fetch.setNotiSettingOfUser(agent.user.id, "block");
      expect((await push(agent.user.id, "Muted")).tokenNum).toBe(0);
      expect(await waitingOf(desktop)).toEqual([]);
    });
  });

  describe("Waiting", () => {
    it("hands what a cut connection missed over once, in order, the last of each tag", async () => {
      const { agent, desktop } = await setup();
      await desktop.comeBack();
      await push(agent.user.id, "seen");
      await until(() => desktop.shown.length === 1);
      await desktop.confirm(desktop.shown.map(({ messageId }) => messageId));
      await desktop.leave();

      await push(agent.user.id, "chat 1", { tag: "chat" });
      await push(agent.user.id, "order");
      await push(agent.user.id, "chat 2", { tag: "chat" });
      await push(agent.user.id, "mail", { tag: "mail" });
      expect((await desktop.comeBack()).map(({ title }) => title)).toEqual(["order", "chat 2", "mail"]);
      expect(desktop.titles).toEqual(["seen", "order", "chat 2", "mail"]);
      await desktop.leave();
      expect(await desktop.comeBack()).toEqual([]);
    });

    it("keeps an unconfirmed message for the next time, though the device heard it", async () => {
      const { agent, desktop } = await setup();
      await desktop.comeBack();
      await push(agent.user.id, "heard");
      await until(() => desktop.shown.length === 1);
      await desktop.leave();
      expect((await desktop.comeBack()).map(({ title }) => title)).toEqual(["heard"]);
      expect(desktop.titles).toEqual(["heard"]);
    });

    it("keeps twenty at most, the newest", async () => {
      const { agent, desktop } = await setup();
      for (let idx = 1; idx <= 25; idx += 1) await push(agent.user.id, `m${idx}`);
      expect((await desktop.comeBack()).map(({ title }) => title)).toEqual(
        Array.from({ length: DesktopInbox.maxWaiting }, (_, idx) => `m${idx + 6}`),
      );
    });

    it("forgets a message once it expired, and sends none that already has", async () => {
      const { agent, desktop } = await setup();
      const expireAt = dayjs().add(1, "second").toDate();
      await push(agent.user.id, "short", { expireAt });
      await push(agent.user.id, "long");
      expect(
        (await push(agent.user.id, "late", { expireAt: dayjs().subtract(1, "second").toDate() })).successCount,
      ).toBe(0);
      expect((await waitingOf(desktop)).map(({ title }) => title)).toEqual(["short", "long"]);
      await Bun.sleep(Math.max(0, expireAt.getTime() - Date.now()) + 1_100);
      expect((await desktop.comeBack()).map(({ title }) => title)).toEqual(["long"]);
    });
  });

  describe("Who gets in", () => {
    const refused = { statusCode: 403 };

    it("lets nobody in with the stored token, a wrong key, or none", async () => {
      const { agent, desktop } = await setup();
      await push(agent.user.id, "secret");
      const isDesktop = spyOn(userService, "isDesktopOfUser");
      for (const bearer of [
        desktop.token,
        hashToken(desktop.token),
        createOpaqueToken(32),
        agent.accessToken.jwt,
        "",
      ]) {
        await desktop.open({ bearer });
        expect(await desktop.join()).toMatchObject(refused);
        expect(await desktop.ask("waitingDesktopMessages", [desktop.userId, desktop.token])).toMatchObject(refused);
        const { messageId } = (await waitingOf(desktop))[0] ?? { messageId: "" };
        expect(await desktop.ask("confirmDesktopMessages", [desktop.userId, desktop.token, [messageId]])).toMatchObject(
          refused,
        );
        await desktop.leave();
      }
      expect(isDesktop).not.toHaveBeenCalled();
      isDesktop.mockRestore();
      expect(await waitingOf(desktop)).toHaveLength(1);
      expect(desktop.shown).toEqual([]);
    });

    it("gives one device nothing of another's, by its room, its owner or both", async () => {
      const [mine, theirs] = [await setup(), await setup()];
      await push(theirs.agent.user.id, "theirs");
      const other = theirs.desktop;
      await mine.desktop.open();
      for (const [userId, token] of [
        [other.userId, other.token],
        [other.userId, mine.desktop.token],
        [mine.desktop.userId, other.token],
      ] as const) {
        expect(await mine.desktop.join(userId, token)).toMatchObject(refused);
        expect(await mine.desktop.ask("waitingDesktopMessages", [userId, token])).toMatchObject(refused);
      }
      await push(theirs.agent.user.id, "theirs again");
      expect((await other.comeBack()).map(({ title }) => title)).toEqual(["theirs", "theirs again"]);
      expect(mine.desktop.shown).toEqual([]);
    });

    it("lets no key in that its owner never registered", async () => {
      const { agent } = await setup();
      const stranger = new TestDesktop(agent.user.id);
      opened.push(stranger);
      await stranger.open();
      expect(await stranger.join()).toMatchObject(refused);
    });

    it("refuses to store a key instead of its hash, and never answers a stored token", async () => {
      const { agent, desktop } = await setup();
      const raw = { ...desktop.deviceToken, token: createOpaqueToken(32) };
      await expect(agent.fetch.addNotiDeviceTokenOfSelf(raw)).rejects.toThrow("user.error.desktopKeyNotHashed");
      const answers = [await agent.fetch.getSelf(), await adminAgent.fetch.user(agent.user.id)];
      expect(JSON.stringify(answers)).not.toContain(desktop.token);
    });
  });

  describe("Signing out", () => {
    const signinsOf = async (agent: userSpec.UserAgent) => await userService.listSigninSessions(agent.user.id);
    const reuseToken = async ({ user }: userSpec.UserAgent) => {
      const [used, next, expiresAt] = [
        hashToken(createOpaqueToken()),
        hashToken(createOpaqueToken()),
        dayjs().add(1, "day"),
      ];
      await userService.userModel.createRefreshSession(user.id, used, expiresAt.toDate());
      await userService.userModel.rotateRefreshSession(used, next, expiresAt.toDate());
      const again = userService.userModel.rotateRefreshSession(
        used,
        hashToken(createOpaqueToken()),
        expiresAt.toDate(),
      );
      await expect(again).rejects.toThrow("shared.error.refreshTokenReuseDetected");
    };
    const ways: [string, (agent: userSpec.UserAgent, desktop: TestDesktop) => Promise<unknown>][] = [
      ["its token is taken off", async (agent, desktop) => await agent.fetch.subNotiDeviceTokenOfSelf(desktop.token)],
      ["it signs out", async (agent) => await agent.fetch.signoutUser(null, null, null)],
      [
        "its session is ended from elsewhere",
        async (agent) => await userService.revokeSigninSession(agent.user.id, (await signinsOf(agent))[0]?.id ?? ""),
      ],
      [
        "every other session is ended",
        async (agent) => await userService.revokeOtherSigninSessions(agent.user.id, "s"),
      ],
      ["a refresh token is used twice", reuseToken],
      ["the password changes", async (agent) => await userService.setPassword(agent.user.id, "new-password")],
      ["the account is restricted", async (agent) => await adminAgent.fetch.restrictUser(agent.user.id, "spam", null)],
      ["the account is removed", async (agent) => await userService.removeUser(agent.user.id)],
    ];
    it.each(ways)("closes the desktop and forgets what waits when %s", async (_way, signOut) => {
      const { agent, desktop } = await setup();
      const staying = await setup();
      await push(agent.user.id, "before");
      await Promise.all([desktop.open(), staying.desktop.open()]);
      expect(await desktop.join()).toMatchObject({ type: "sub", subscribe: true });
      await staying.desktop.join();
      await signOut(agent, desktop);
      await until(() => desktop.closed);
      expect(desktop.closed).toEqual(revoked);
      expect(await waitingOf(desktop)).toEqual([]);
      await push(agent.user.id, "after");
      await desktop.open();
      expect(await desktop.join()).toMatchObject({ statusCode: 403 });
      expect(await waitingOf(desktop)).toEqual([]);
      expect(desktop.shown).toEqual([]);
      expect(staying.desktop.closed).toBeNull();
      expect(await signinsOf(staying.agent)).not.toEqual([]);
    });
  });

  it("stores no desktop for a session that was signed out while it registered", async () => {
    const { agent, desktop } = await setup();
    const { user } = agent;
    const late = new TestDesktop(user.id);
    const register = async (sessionId?: string) =>
      await userService.userModel.addNotiDeviceToken(user.id, { ...late.deviceToken, sessionId });
    expect(await register("signed-out")).toBe(false);
    expect(await register()).toBe(false);
    const { deviceTokens = [] } = (await userService.userModel.getNotiInfo(user.id)) ?? {};
    expect(deviceTokens.map(({ token }) => token)).toEqual([desktop.token]);
  });

  it("lets no desktop in whose session ran out, though its token is still kept", async () => {
    const { agent, desktop } = await setup();
    const { user } = agent;
    const expiresAt = dayjs().add(2, "second");
    const session = await userService.userModel.createRefreshSession(
      user.id,
      hashToken(createOpaqueToken()),
      expiresAt.toDate(),
    );
    const brief = new TestDesktop(user.id);
    opened.push(brief);
    const stored = { ...brief.deviceToken, sessionId: session.id };
    expect(await userService.userModel.addNotiDeviceToken(user.id, stored)).toBe(true);
    await brief.open();
    expect(await brief.join()).toMatchObject({ type: "sub", subscribe: true });
    await Bun.sleep(Math.max(0, expiresAt.valueOf() - Date.now()) + 1_100);
    expect(await brief.ask("waitingDesktopMessages", [user.id, brief.token])).toMatchObject({ statusCode: 403 });
    expect(await desktop.comeBack()).toEqual([]);
  });

  it("closes a desktop once the transaction that took it off has ended, and not when that one fails", async () => {
    const { agent, desktop } = await setup();
    await push(agent.user.id, "kept");
    await desktop.open();
    await desktop.join();
    const takeOff = async (isFailing: boolean) =>
      await userService.transaction(async () => {
        await userService.subNotiDeviceTokenOfUser(agent.user.id, desktop.token);
        await Bun.sleep(100);
        expect(desktop.closed).toBeNull();
        if (isFailing) throw new Error("rolled back");
      });
    await expect(takeOff(true)).rejects.toThrow("rolled back");
    await Bun.sleep(100);
    expect(desktop.closed).toBeNull();
    expect(await waitingOf(desktop)).toHaveLength(1);
    await takeOff(false);
    await until(() => desktop.closed);
    expect(await waitingOf(desktop)).toEqual([]);
  });

  it("writes no text of a message and no device key into the log", async () => {
    const lines: string[] = [];
    const sink = (entry: object) => void lines.push(JSON.stringify(entry));
    const { agent, desktop } = await setup();
    Logger.addSink(sink, { minLevel: "trace" });
    try {
      await push(agent.user.id, "Lab result", { content: "positive", url: "/result/77", tag: "result-77" });
      await desktop.comeBack();
      await push(agent.user.id, "Lab result", { content: "positive", url: "/result/77", tag: "result-77" });
      await until(() => desktop.shown.length === 2);
      const failing = spyOn(DesktopInbox.prototype, "add").mockRejectedValue(new Error("the cache is away"));
      await push(agent.user.id, "Lab result", { content: "positive", url: "/result/77", tag: "result-77" });
      failing.mockRestore();
    } finally {
      Logger.removeSink(sink);
    }
    expect(lines.join("\n")).toContain("the cache is away");
    for (const secret of ["Lab result", "positive", "result", desktop.deviceKey])
      expect(lines.join("\n")).not.toContain(secret);
  });
});
