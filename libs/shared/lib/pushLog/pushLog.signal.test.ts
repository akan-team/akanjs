import { beforeAll, describe, expect, it } from "bun:test";
import * as adminSpec from "@libs/shared/lib/admin/admin.signal.spec";
import * as userSpec from "@libs/shared/lib/user/user.signal.spec";
import { getApiPrefix } from "akanjs/base";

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
});
