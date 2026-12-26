import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as adminSpec from "@libs/shared/lib/admin/admin.signal.spec";
import * as notificationSpec from "@libs/shared/lib/notification/notification.signal.spec";
import * as userSpec from "@libs/shared/lib/user/user.signal.spec";
import { dayjs, getApiPrefix } from "akanjs/base";
import { getLiveService, getOrSetupSignalTestFetch } from "akanjs/test";

import type * as cnst from "../cnst";
import { NotificationService } from "./notification.service";

describe("Notification Signal", () => {
  describe("Notification Service", () => {
    let adminAgent: userSpec.AdminAgent;
    let userAgent: userSpec.UserAgent;
    let notification: cnst.Notification;
    beforeAll(async () => {
      adminAgent = await adminSpec.getAdminAgentWithInitialize();
      userAgent = await userSpec.getUserAgentWithPassword();
    });

    it("can create notification", async () => {
      notification = await notificationSpec.createNotification(adminAgent, userAgent);
      expect(notification.id).toBeTruthy();
    });

    // The record names the user it was addressed to, and that field is not secret.
    it("does not answer a notification record to a signed-in non-admin", async () => {
      await expect(userAgent.fetch.notification(notification.id)).rejects.toThrow();
    });

    it("records a notification an admin sends to one user", async () => {
      const sent = await adminAgent.fetch.sendPushNotification({
        title: "Maintenance tonight",
        content: "The service pauses at 2am.",
        level: "notice",
        type: "user",
        userId: userAgent.user.id,
      });
      expect(sent).toMatchObject({ type: "user", userId: userAgent.user.id });
    });

    it("refuses a one-user notification that names nobody", async () => {
      const input = { title: "Lost", content: "Goes nowhere.", level: "notice", type: "user" } as const;
      await expect(adminAgent.fetch.sendPushNotification(input)).rejects.toThrow();
    });

    it("refuses to send a push for a signed-in non-admin", async () => {
      const input = { title: "Spam", content: "To everyone.", level: "notice", type: "all" } as const;
      await expect(userAgent.fetch.sendPushNotification(input)).rejects.toThrow();
    });
  });

  describe("Device Registration", () => {
    const dummyDevice = {
      token: "dummy",
      provider: "fcm",
      platform: "web",
      deviceId: "dummy-device",
      updatedAt: dayjs(),
    } as const;
    let userAgent: userSpec.UserAgent;
    beforeAll(async () => {
      userAgent = await userSpec.getUserAgentWithPassword();
      await userAgent.fetch.addNotiDeviceTokenOfSelf(dummyDevice);
    });

    // `notiInfo` is secret, so the settings screen has no way to read its own state off `self`.
    it("tells whether this device's token is registered", async () => {
      expect(await userAgent.fetch.hasNotiDeviceTokenOfSelf("dummy")).toBe(true);
      expect(await userAgent.fetch.hasNotiDeviceTokenOfSelf("never-registered")).toBe(false);
    });

    it("stops telling once the token is removed", async () => {
      expect(await userAgent.fetch.subNotiDeviceTokenOfSelf("dummy")).toBeTruthy();
      expect(await userAgent.fetch.hasNotiDeviceTokenOfSelf("dummy")).toBe(false);
      expect(await userAgent.fetch.addNotiDeviceTokenOfSelf(dummyDevice)).toBeTruthy();
    });

    // A rotated token comes from the same installation; keeping both would push twice to one phone.
    it("replaces the token an installation had when it registers a new one", async () => {
      expect(await userAgent.fetch.addNotiDeviceTokenOfSelf({ ...dummyDevice, token: "rotated" })).toBeTruthy();
      expect(await userAgent.fetch.hasNotiDeviceTokenOfSelf("rotated")).toBe(true);
      expect(await userAgent.fetch.hasNotiDeviceTokenOfSelf("dummy")).toBe(false);
    });

    it("moves a device's token to the account that registers it next", async () => {
      const nextAgent = await userSpec.getUserAgentWithPassword();
      expect(await nextAgent.fetch.addNotiDeviceTokenOfSelf({ ...dummyDevice, token: "rotated" })).toBeTruthy();
      expect(await nextAgent.fetch.hasNotiDeviceTokenOfSelf("rotated")).toBe(true);
      expect(await userAgent.fetch.hasNotiDeviceTokenOfSelf("rotated")).toBe(false);
      expect(await userAgent.fetch.addNotiDeviceTokenOfSelf({ ...dummyDevice, token: "rotated" })).toBeTruthy();
      expect(await nextAgent.fetch.hasNotiDeviceTokenOfSelf("rotated")).toBe(false);
    });

    it("answers the caller's own noti setting, and reflects a change to it", async () => {
      expect(await userAgent.fetch.notiSettingOfSelf()).toBe("normal");
      expect(await userAgent.fetch.setNotiSettingOfUser(userAgent.user.id, "fewer")).toBeTruthy();
      expect(await userAgent.fetch.notiSettingOfSelf()).toBe("fewer");
    });

    it("refuses an anonymous caller on every device endpoint", async () => {
      const anonFetch = await getOrSetupSignalTestFetch<typeof userAgent.fetch>();
      await expect(anonFetch.hasNotiDeviceTokenOfSelf("dummy")).rejects.toThrow();
      await expect(anonFetch.notiSettingOfSelf()).rejects.toThrow();
      await expect(anonFetch.addNotiDeviceTokenOfSelf(dummyDevice)).rejects.toThrow();
    });
  });

  describe("Icon Number", () => {
    const phoneOf = (token: string, provider: "apns" | "fcm") =>
      ({ token, provider, platform: provider === "apns" ? "ios" : "android", updatedAt: dayjs() }) as const;
    let notificationService: NotificationService;
    let mina: userSpec.UserAgent;
    let june: userSpec.UserAgent;
    beforeAll(async () => {
      notificationService = getLiveService<NotificationService>("notification");
      mina = await userSpec.getUserAgentWithPassword();
      june = await userSpec.getUserAgentWithPassword();
      await mina.fetch.addNotiDeviceTokenOfSelf(phoneOf("mina-iphone", "apns"));
      await mina.fetch.addNotiDeviceTokenOfSelf(phoneOf("mina-android", "fcm"));
      await june.fetch.addNotiDeviceTokenOfSelf(phoneOf("june-iphone", "apns"));
    });
    const sentBy = async (send: () => Promise<unknown>) => {
      const sendEach = spyOn(notificationService.pushNotificationServer, "sendEach");
      await send();
      const sent = sendEach.mock.calls.flatMap(([targets, message]) =>
        targets.map(({ token }) => ({ token, message })),
      );
      sendEach.mockRestore();
      return new Map(sent.map(({ token, message }) => [token, message]));
    };

    it("puts each person's own count on their iPhone, and none on Android", async () => {
      notificationService.useBadgeCounter(
        async (userIds) => new Map(userIds.map((id) => [id, id === mina.user.id ? 3 : 1])),
      );
      const push = { title: "Design", content: "Looks good", level: "notice", sender: { name: "Ann" } } as const;
      const sent = await sentBy(() => notificationService.push([mina.user.id, june.user.id], push));
      expect(sent.get("mina-iphone")).toMatchObject({ badge: 3, sender: { name: "Ann" } });
      expect(sent.get("june-iphone")?.badge).toBe(1);
      expect(sent.get("mina-android")?.badge).toBeUndefined();
    });

    it("still sends when the count fails, and to a number the caller names", async () => {
      notificationService.useBadgeCounter(() => Promise.reject(new Error("the count is down")));
      const push = { title: "Design", content: "Looks good", level: "notice" } as const;
      const uncounted = await sentBy(() => notificationService.push([mina.user.id], push));
      expect(uncounted.get("mina-iphone")).toMatchObject({ title: "Design", badge: undefined });
      const named = await sentBy(() => notificationService.push([mina.user.id], { ...push, badge: 9 }));
      expect([named.get("mina-iphone")?.badge, named.get("mina-android")?.badge]).toEqual([9, 9]);
    });

    it("brings the number down once the person has read, on iPhones alone", async () => {
      const sendBadge = spyOn(notificationService.pushNotificationServer, "sendBadge");
      notificationService.useBadgeCounter(async () => new Map());
      expect(await notificationService.syncBadgeOfUser(mina.user.id)).toBe(0);
      expect(sendBadge.mock.calls[0]?.[0].map(({ token }) => token)).toEqual(["mina-iphone"]);
      await mina.fetch.setNotiSettingOfUser(mina.user.id, "block");
      expect(await notificationService.syncBadgeOfUser(mina.user.id)).toBeNull();
      notificationService.useBadgeCounter(null);
      expect(await notificationService.syncBadgeOfUser(june.user.id)).toBeNull();
      expect(sendBadge).toHaveBeenCalledTimes(1);
      sendBadge.mockRestore();
    });
  });

  describe("Buttons", () => {
    it("tells the sender which devices draw them, as each one's own registration said", async () => {
      const notificationService = getLiveService<NotificationService>("notification");
      const { fetch, user } = await userSpec.getUserAgentWithPassword();
      const phone = { provider: "fcm", platform: "android", updatedAt: dayjs() } as const;
      const draws = ["buttons:chat"];
      await fetch.addNotiDeviceTokenOfSelf({ ...phone, token: "phone-new", deviceId: "phone-new", draws });
      await fetch.addNotiDeviceTokenOfSelf({ ...phone, token: "phone-old", deviceId: "phone-old" });
      const sendEach = spyOn(notificationService.pushNotificationServer, "sendEach");
      const drawersOf = async () => {
        const data = { chatId: "1" };
        await notificationService.push([user.id], { title: "Mina", level: "notice", buttons: "chat", data });
        const [targets = [], message] = sendEach.mock.calls.pop() ?? [];
        expect(message).toMatchObject({ buttons: "chat", data });
        return new Map(targets.map((target) => [target.token, target.draws ?? []]));
      };
      expect(await drawersOf()).toEqual(
        new Map([
          ["phone-new", draws],
          ["phone-old", []],
        ]),
      );

      await fetch.addNotiDeviceTokenOfSelf({ ...phone, token: "phone-new", deviceId: "phone-new" });
      expect(await drawersOf()).toEqual(
        new Map([
          ["phone-old", []],
          ["phone-new", []],
        ]),
      );
      sendEach.mockRestore();
    });

    //? Over the wire: this server's own client leaves out what its constant does not hold.
    it("takes a registration that knows less than this server, and one that knows more", async () => {
      const { fetch, accessToken } = await userSpec.getUserAgentWithPassword();
      const register = async (deviceToken: object) => {
        const path = `${getApiPrefix()}/user/addNotiDeviceTokenOfSelf`;
        const answer = await globalThis.fetch(`http://localhost:${process.env.PORT}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${accessToken.jwt}` },
          body: JSON.stringify({ deviceToken: { ...deviceToken, platform: "android", updatedAt: dayjs() } }),
        });
        return answer.ok;
      };
      expect(await register({ token: "earlier", provider: "fcm" })).toBe(true);
      expect(await register({ token: "later", provider: "fcm", draws: ["buttons:chat"], later: ["more"] })).toBe(true);
      expect(await fetch.hasNotiDeviceTokenOfSelf("earlier")).toBe(true);
      expect(await fetch.hasNotiDeviceTokenOfSelf("later")).toBe(true);
    });
  });

  /**
   * The recipient gate, read without a push adaptor: with no APNs or firebase credentials a send is a no-op,
   * which would prove nothing about who it would have reached.
   */
  describe("Recipient Gate", () => {
    const { notiInfoOf } = notificationSpec;

    it("accepts a normal recipient who has a device", () => {
      expect(NotificationService.accepts(notiInfoOf("normal", ["t"]), "notice")).toBe(true);
    });

    it("refuses a recipient with no device, and one with no notiInfo at all", () => {
      expect(NotificationService.accepts(notiInfoOf("normal", []), "notice")).toBe(false);
      expect(NotificationService.accepts(undefined, "notice")).toBe(false);
    });

    it("refuses block and disagree at every level", () => {
      expect(NotificationService.accepts(notiInfoOf("block", ["t"]), "actionRequired")).toBe(false);
      expect(NotificationService.accepts(notiInfoOf("disagree", ["t"]), "actionRequired")).toBe(false);
    });

    it("lets only what has to be acted on through `fewer`", () => {
      expect(NotificationService.accepts(notiInfoOf("fewer", ["t"]), "actionRequired")).toBe(true);
      expect(NotificationService.accepts(notiInfoOf("fewer", ["t"]), "essential")).toBe(true);
      expect(NotificationService.accepts(notiInfoOf("fewer", ["t"]), "notice")).toBe(false);
      expect(NotificationService.accepts(notiInfoOf("fewer", ["t"]), "advertise")).toBe(false);
    });

    it("holds a recipient whose pause has not run out, and releases one whose has", () => {
      const paused = notiInfoOf("normal", ["t"], dayjs().add(1, "hour"));
      const released = notiInfoOf("normal", ["t"], dayjs().subtract(1, "hour"));
      expect(NotificationService.accepts(paused, "actionRequired")).toBe(false);
      expect(NotificationService.accepts(released, "actionRequired")).toBe(true);
    });
  });
});
