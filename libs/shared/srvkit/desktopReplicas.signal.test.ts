import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { TestDesktop } from "@libs/shared/lib/_desktopPush/desktopPush.signal.spec";
import * as adminSpec from "@libs/shared/lib/admin/admin.signal.spec";
import type { NotificationService } from "@libs/shared/lib/notification/notification.service";
import type { UserService } from "@libs/shared/lib/user/user.service";
import * as userSpec from "@libs/shared/lib/user/user.signal.spec";
import { configureSignalTest, getLiveService, until } from "akanjs/test";

import { SecondReplica } from "./secondReplica.spec";

configureSignalTest({ storage: "tempFile" });

//? The second process opens the file of the first; on Postgres it would need the schema this run was given.
describe.skipIf(process.env.AKAN_TEST_DATABASE_MODE === "cluster")("Desktop push over two replicas", () => {
  let notificationService: NotificationService;
  let userService: UserService;
  let agent: userSpec.UserAgent;
  let there: SecondReplica;
  const opened: TestDesktop[] = [];

  beforeAll(async () => {
    await adminSpec.getAdminAgentWithInitialize();
    agent = await userSpec.getUserAgentWithPassword();
    notificationService = getLiveService<NotificationService>("notification");
    userService = getLiveService<UserService>("user");
    there = await SecondReplica.start(userService);
  });

  afterAll(async () => {
    await Promise.all(opened.map(async (desktop) => await desktop.leave()));
    await there.stop();
  });

  const desktopOf = async () => {
    const desktop = new TestDesktop(agent.user.id);
    opened.push(desktop);
    await agent.fetch.addNotiDeviceTokenOfSelf(desktop.deviceToken);
    return desktop;
  };
  const pushHere = async (title: string) =>
    await notificationService.push([agent.user.id], { title, content: "body", level: "notice", isRecorded: false });

  it("reaches a desktop whichever replica sends and whichever it is connected to", async () => {
    const [onThis, onOther] = [await desktopOf(), await desktopOf()];
    await Promise.all([onThis.comeBack(), onOther.comeBack({ port: there.port })]);
    await pushHere("from here");
    await there.push(agent.user.id, "from there");
    await until(() => onThis.shown.length === 2 && onOther.shown.length === 2);
    expect([onThis.titles, onOther.titles]).toEqual([
      ["from here", "from there"],
      ["from here", "from there"],
    ]);
  });

  it("hands what one replica kept over on the other, once", async () => {
    const desktop = await desktopOf();
    await pushHere("one");
    await there.push(agent.user.id, "two");
    expect((await desktop.comeBack({ port: there.port })).map(({ title }) => title)).toEqual(["one", "two"]);
    await desktop.leave();
    expect(await desktop.comeBack()).toEqual([]);
  });

  it("closes the connection on the other replica when the token is taken off, and sends nothing after", async () => {
    const [onThis, onOther] = [await desktopOf(), await desktopOf()];
    await Promise.all([onThis.comeBack(), onOther.comeBack({ port: there.port })]);
    await agent.fetch.subNotiDeviceTokenOfSelf(onOther.token);
    await there.signOut(agent.user.id, onThis.token);
    await until(() => onThis.closed && onOther.closed);
    expect([onThis.closed, onOther.closed]).toEqual([
      { code: 4401, reason: "credential revoked" },
      { code: 4401, reason: "credential revoked" },
    ]);
    await pushHere("after");
    await there.push(agent.user.id, "after");
    await onOther.open({ port: there.port });
    expect(await onOther.join()).toMatchObject({ statusCode: 403 });
    expect([onThis.titles, onOther.titles]).toEqual([[], []]);
  });
});
