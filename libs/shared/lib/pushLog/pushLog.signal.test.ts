import { afterEach, beforeAll, describe, expect, it, setSystemTime } from "bun:test";
import * as adminSpec from "@libs/shared/lib/admin/admin.signal.spec";
import * as userSpec from "@libs/shared/lib/user/user.signal.spec";
import { type Dayjs, dayjs, getApiPrefix } from "akanjs/base";
import { getLiveService, runInternal } from "akanjs/test";

import type * as srv from "../srv";

describe("PushLog Signal", () => {
  let adminAgent: userSpec.AdminAgent;
  let reader: userSpec.UserAgent;
  let stranger: userSpec.UserAgent;
  const sendTo = async (userId: string, title: string) =>
    await adminAgent.fetch.sendPushNotification({
      title,
      content: `${title} body`,
      level: "notice",
      type: "user",
      userId,
    });
  beforeAll(async () => {
    adminAgent = await adminSpec.getAdminAgentWithInitialize();
    reader = await userSpec.getUserAgentWithPassword();
    stranger = await userSpec.getUserAgentWithPassword();
  });

  it("logs a push for the person it was addressed to, though no device of theirs could take it", async () => {
    await sendTo(reader.user.id, "Kept for you");
    const logged = (await reader.fetch.pushLogListInSelf()).find((log) => log.title === "Kept for you");
    expect(logged).toMatchObject({ content: "Kept for you body", status: "unread", user: reader.user.id });
    expect((await stranger.fetch.pushLogListInSelf()).some((log) => log.title === "Kept for you")).toBe(false);
  });

  it("serves no read of anybody else's rows, to an administrator either", async () => {
    const logId = (await reader.fetch.pushLogListInSelf()).find((log) => log.title === "Kept for you")?.id ?? "";
    await expect(adminAgent.fetch.pushLogList()).rejects.toThrow(/Access denied/);
    await expect(adminAgent.fetch.pushLogInsight()).rejects.toThrow(/Access denied/);
    const url = `http://localhost:${process.env.PORT}${getApiPrefix()}/pushLog/pushLog/${logId}`;
    const headers = { authorization: `Bearer ${adminAgent.accessToken.jwt}` };
    expect((await globalThis.fetch(url, { headers })).status).toBe(403);
  });

  it("lets only its person read a row, and reads every unread one at once", async () => {
    const logged = (await reader.fetch.pushLogListInSelf()).find((log) => log.title === "Kept for you");
    const logId = logged?.id ?? "";
    for (const triedId of [logId, "0".repeat(24)])
      await expect(stranger.fetch.readPushLog(triedId)).rejects.toThrow(/pushLog.error.notRecipient/);
    expect((await reader.fetch.readPushLog(logId)).status).toBe("read");
    await sendTo(reader.user.id, "One more");
    expect(await reader.fetch.unreadPushLogNumOfSelf()).toBeGreaterThan(0);
    expect(await reader.fetch.readAllPushLogOfSelf()).toBe(true);
    expect(await reader.fetch.unreadPushLogNumOfSelf()).toBe(0);
  });

  describe("of a member who left", () => {
    const rowNumOf = async (userId: string) =>
      await getLiveService<srv.PushLogService>("pushLog").pushLogModel.PushLog.count(
        { user: userId },
        { withRemoved: true },
      );
    const setPurgeAfterDays = (purgeAfterDays: number | null) => {
      getLiveService<srv.UserService>("user").leavePolicy.purgeAfterDays = purgeAfterDays;
    };
    const purgeAt = async (at: Dayjs) => {
      setSystemTime(at.toDate());
      await runInternal("user", "purgeDepartures");
      await runInternal("pushLog", "purgeExpiredPushLogs");
    };
    const getMemberWithPush = async () => {
      const agent = await userSpec.getUserAgentWithPassword();
      await sendTo(agent.user.id, "Before the departure");
      return agent;
    };
    afterEach(() => {
      setPurgeAfterDays(null);
      setSystemTime();
    });

    it("goes with the member's row where that is sooner than its own days, and nobody else's does", async () => {
      const [left, stayed] = [await getMemberWithPush(), await getMemberWithPush()];
      await left.fetch.leaveSelf(null);
      const leftAt = dayjs();
      const rowNums = async () => [await rowNumOf(left.user.id), await rowNumOf(stayed.user.id)];
      await purgeAt(leftAt.add(3, "day"));
      expect(await rowNums()).toEqual([1, 1]);

      setPurgeAfterDays(2);
      await purgeAt(leftAt.add(47, "hour"));
      expect(await rowNums()).toEqual([1, 1]);
      await purgeAt(leftAt.add(49, "hour"));
      expect(await rowNums()).toEqual([0, 1]);
    });

    it("goes after its own days where the member's row stays longer", async () => {
      const left = await getMemberWithPush();
      await left.fetch.leaveSelf(null);
      setPurgeAfterDays(90);
      await purgeAt(dayjs().add(31, "day"));
      expect(await rowNumOf(left.user.id)).toBe(0);
      const { User } = getLiveService<srv.UserService>("user").userModel;
      expect(await User.count({ id: left.user.id }, { withRemoved: true })).toBe(1);
    });

    it("is not begun again by a push that still names them", async () => {
      const [left, stayed] = [await getMemberWithPush(), await getMemberWithPush()];
      await left.fetch.leaveSelf(null);
      const push = { title: "After the departure", content: "body", level: "notice" } as const;
      await getLiveService<srv.NotificationService>("notification").push([left.user.id, stayed.user.id], push);
      expect([await rowNumOf(left.user.id), await rowNumOf(stayed.user.id)]).toEqual([1, 2]);
    });
  });
});
