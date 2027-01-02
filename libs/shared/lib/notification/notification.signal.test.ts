import { beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import * as adminSpec from "@libs/shared/lib/admin/admin.signal.spec";
import * as notificationSpec from "@libs/shared/lib/notification/notification.signal.spec";
import * as userSpec from "@libs/shared/lib/user/user.signal.spec";
import { PushAnswerTicket, PushPictureTicket } from "@libs/shared/srvkit";
import { jwtSign } from "@libs/util/srvkit";
import { dayjs, getApiPrefix } from "akanjs/base";
import { getLiveService, getOrSetupSignalTestFetch, until } from "akanjs/test";

import type * as cnst from "../cnst";
import { Err } from "../dict";
import type { UserService } from "../user/user.service";
import { NotificationService, type PushAnswer } from "./notification.service";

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

  //? Over the wire and signed out, as a phone sends it from its notification tray.
  describe("Answers", () => {
    const phone = { provider: "fcm", platform: "android" } as const;
    const draws = ["answers", "buttons:chat"];
    const heard: PushAnswer[] = [];
    let onAnswer: (answer: PushAnswer) => Promise<unknown> | unknown = () => undefined;
    let notificationService: NotificationService;
    let userService: UserService;
    let mina: userSpec.UserAgent;
    beforeAll(async () => {
      notificationService = getLiveService<NotificationService>("notification");
      userService = getLiveService<UserService>("user");
      notificationService.useAnswers({
        chat: async (answer) => {
          heard.push(answer);
          await onAnswer(answer);
        },
      });
      mina = await userSpec.getUserAgentWithPassword();
      await mina.fetch.addNotiDeviceTokenOfSelf({
        ...phone,
        token: "mina",
        deviceId: "mina",
        draws,
        updatedAt: dayjs(),
      });
    });
    beforeEach(() => {
      heard.length = 0;
      onAnswer = () => undefined;
    });
    const targetsOf = async (userId: string, payload: object = {}) => {
      const sendEach = spyOn(notificationService.pushNotificationServer, "sendEach");
      await notificationService.push([userId], { title: "Ann", level: "notice", buttons: "chat", ...payload });
      const targets = sendEach.mock.calls.flatMap(([each]) => each);
      sendEach.mockRestore();
      return new Map(targets.map(({ token, ticket }) => [token, ticket]));
    };
    const ticketOf = async (payload: object = {}) => (await targetsOf(mina.user.id, payload)).get("mina") ?? "";
    const post = async (body: object) => {
      const answer = await globalThis.fetch(
        `http://localhost:${process.env.PORT}${getApiPrefix()}/notification/answerPush`,
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
      );
      return answer.status;
    };
    const claims = { pushId: "p1", buttons: "chat", data: {} };
    const sign = async (userId: string, sessionId: string, secret = notificationService.jwtSecret, expireAt?: Date) =>
      (await PushAnswerTicket.sign({ ...claims, userId, sessionId }, secret, expireAt)) ?? "";
    const sessionOf = async (userId: string) => (await userService.listSigninSessions(userId))[0]?.id ?? "";

    it("runs the handler as the person the push went to, with the push's own data", async () => {
      const ticket = await ticketOf({ data: { chatId: "7" } });
      expect(await post({ ticket, button: "reply", text: "On my way" })).toBe(200);
      expect(heard).toEqual([{ userId: mina.user.id, button: "reply", text: "On my way", data: { chatId: "7" } }]);
      expect(await post({ ticket: await ticketOf(), button: "mute" })).toBe(200);
      expect(heard[1]).toEqual({ userId: mina.user.id, button: "mute", text: null, data: {} });
    });

    it("refuses what no push brought: nothing, a text, a session's token, another key's ticket", async () => {
      const sessionId = await sessionOf(mina.user.id);
      const ticket = await ticketOf();
      const [head = "", body = "", seal = ""] = ticket.split(".");
      const asJune = Buffer.from(body, "base64url").toString().replace(mina.user.id, "000000000000000000000000");
      const forged = [
        "",
        "ticket",
        mina.accessToken.jwt,
        await sign(mina.user.id, sessionId, "another secret"),
        await jwtSign({ ...claims, sub: mina.user.id, sid: sessionId }, notificationService.jwtSecret, {
          expiresAt: dayjs().add(1, "hour"),
          jwtId: "p1",
        }),
        `${head}.${Buffer.from(asJune).toString("base64url")}.${seal}`,
        `${Buffer.from('{"alg":"none"}').toString("base64url")}.${body}.`,
      ];
      for (const each of forged) expect(await post({ ticket: each, button: "reply", text: "hi" })).toBe(403);
      expect(heard).toEqual([]);
      expect(await post({ ticket: await sign(mina.user.id, sessionId), button: "reply", text: "hi" })).toBe(200);
    });

    it("signs nobody in", async () => {
      const ticket = await ticketOf();
      const stranger = await getOrSetupSignalTestFetch<typeof mina.fetch>();
      const asMina = stranger.clone({ jwt: ticket }) as typeof mina.fetch;
      await expect(asMina.notiSettingOfSelf()).rejects.toThrow();
    });

    it("refuses an answer after its time, which is the push's own or three days", async () => {
      const sessionId = await sessionOf(mina.user.id);
      const past = await sign(mina.user.id, sessionId, undefined, new Date(Date.now() - 1_000));
      expect(await post({ ticket: past, button: "reply", text: "late" })).toBe(403);
      const expiryOf = async (expireAt?: Date) => {
        const [, body = ""] = (await ticketOf({ expireAt })).split(".");
        const { exp } = JSON.parse(Buffer.from(body, "base64url").toString()) as { exp: number };
        return Math.round((exp * 1_000 - Date.now()) / 60_000);
      };
      expect(await expiryOf(new Date(Date.now() + 600_000))).toBe(10);
      expect(await expiryOf()).toBe(3 * 24 * 60);
      expect(await expiryOf(new Date(Date.now() + 30 * 86_400_000))).toBe(3 * 24 * 60);
      expect(heard).toEqual([]);
    });

    it("runs once, however often and from however many devices one push is answered", async () => {
      const { jwt } = await userService._issueUserToken(await userService.getUser(mina.user.id));
      const tablet = { ...phone, token: "mina-tablet", deviceId: "mina-tablet", draws, updatedAt: dayjs() };
      await (mina.fetch.clone({ jwt }) as typeof mina.fetch).addNotiDeviceTokenOfSelf(tablet);
      const tickets = [...(await targetsOf(mina.user.id)).values()].map((ticket) => ticket ?? "");
      expect(new Set(tickets).size).toBe(2);
      const answer = { button: "reply", text: "Yes" };
      expect(await post({ ...answer, ticket: tickets[0] })).toBe(200);
      for (const ticket of [...tickets, ...tickets]) expect(await post({ ...answer, ticket })).toBe(200);
      expect(heard).toHaveLength(1);
      for (const ticket of tickets) {
        expect(await post({ ticket, button: "reply", text: "No" })).toBe(409);
        expect(await post({ ticket, button: "mute" })).toBe(409);
      }
      expect(heard).toHaveLength(1);
      expect(await post({ ...answer, ticket: await ticketOf() })).toBe(200);
      expect(heard).toHaveLength(2);
      await mina.fetch.subNotiDeviceTokenOfSelf("mina-tablet");
    });

    it("runs once for answers sent together, and tells the ones that wait to come back", async () => {
      const ticket = await ticketOf();
      const { promise, resolve } = Promise.withResolvers<void>();
      onAnswer = () => promise;
      const answer = { ticket, button: "reply", text: "Yes" };
      const first = post(answer);
      await until(() => heard.length > 0);
      expect(await Promise.all([post(answer), post(answer)])).toEqual([425, 425]);
      expect(await post({ ...answer, text: "No" })).toBe(409);
      resolve();
      expect(await first).toBe(200);
      expect(await post(answer)).toBe(200);
      expect(heard).toHaveLength(1);
    });

    it("lets a failed answer be sent again, and passes the handler's own refusal on", async () => {
      const answer = { ticket: await ticketOf(), button: "reply", text: "Yes" };
      onAnswer = () => Promise.reject(new Error("the database is away"));
      expect(await post(answer)).toBe(500);
      onAnswer = () => Promise.reject(new Err("notification.error.recipientRequired", undefined, { statusCode: 403 }));
      expect(await post(answer)).toBe(403);
      onAnswer = () => undefined;
      expect(await post({ ...answer, text: "Yes, later" })).toBe(200);
      expect(heard).toHaveLength(3);
    });

    it("tells how the handler ended when the cache is gone right after it", async () => {
      const lost = () => Promise.reject(new Error("the cache is away"));
      const keepAnswer = spyOn(notificationService.notificationModel, "keepAnswer").mockImplementationOnce(lost);
      const dropAnswer = spyOn(notificationService.notificationModel, "dropAnswer").mockImplementationOnce(lost);
      expect(await post({ ticket: await ticketOf(), button: "reply", text: "Yes" })).toBe(200);
      onAnswer = () => Promise.reject(new Err("notification.error.recipientRequired", undefined, { statusCode: 403 }));
      expect(await post({ ticket: await ticketOf(), button: "reply", text: "Yes" })).toBe(403);
      expect([keepAnswer.mock.calls.length, dropAnswer.mock.calls.length]).toEqual([1, 1]);
      keepAnswer.mockRestore();
      dropAnswer.mockRestore();
    });

    it("refuses once the session of the device has ended, and nobody else's", async () => {
      const june = await userSpec.getUserAgentWithPassword();
      await june.fetch.addNotiDeviceTokenOfSelf({ ...phone, token: "june", draws, updatedAt: dayjs() });
      const ticket = (await targetsOf(june.user.id)).get("june") ?? "";
      const minas = await ticketOf();
      await userService.revokeSigninSession(june.user.id, await sessionOf(june.user.id));
      expect(await post({ ticket, button: "reply", text: "hi" })).toBe(403);
      expect(await post({ ticket: minas, button: "reply", text: "hi" })).toBe(200);
      expect(await post({ ticket: await sign(june.user.id, await sessionOf(mina.user.id)), button: "reply" })).toBe(
        403,
      );
      expect(heard.map(({ userId }) => userId)).toEqual([mina.user.id]);
    });

    it("refuses a restricted person", async () => {
      const june = await userSpec.getUserAgentWithPassword();
      const ticket = await sign(june.user.id, await sessionOf(june.user.id));
      await userService.restrictUser(june.user.id, "spam", dayjs().add(1, "day"));
      expect(await post({ ticket, button: "reply", text: "hi" })).toBe(403);
      expect(heard).toEqual([]);
    });

    it("takes a plain text of a phone's length and nothing else", async () => {
      const ticket = await ticketOf();
      expect(await post({ ticket, button: "reply", text: "a".repeat(4_001) })).toBe(400);
      expect(await post({ ticket, button: "b".repeat(65) })).toBe(400);
      expect(await post({ ticket, button: "" })).toBe(400);
      expect(heard).toEqual([]);
      const text = "가".repeat(4_000);
      expect(await post({ ticket, button: "reply", text })).toBe(200);
      const other = await ticketOf();
      expect(await post({ ticket: other, button: "reply", text: { $ne: null } })).toBe(400);
      expect(await post({ ticket: other, button: ["reply"] })).toBe(400);
      expect(heard.map(({ button, text }) => ({ button, text }))).toEqual([{ button: "reply", text }]);
    });

    it("gives a ticket only to a device that answers itself, for buttons somebody hears", async () => {
      const devices = {
        "draws-only": { draws: ["buttons:chat"] },
        "other-buttons": { draws: ["answers", "buttons:vote"] },
        earlier: {},
      };
      for (const [token, device] of Object.entries(devices))
        await mina.fetch.addNotiDeviceTokenOfSelf({ ...phone, token, deviceId: token, updatedAt: dayjs(), ...device });
      const tickets = await targetsOf(mina.user.id);
      expect(tickets.get("mina")).toBeTruthy();
      for (const token of Object.keys(devices)) expect([token, tickets.get(token)]).toEqual([token, undefined]);
      expect((await targetsOf(mina.user.id, { buttons: "vote" })).get("other-buttons")).toBeUndefined();
      expect((await targetsOf(mina.user.id, { buttons: undefined })).get("mina")).toBeUndefined();
      expect((await targetsOf(mina.user.id, { data: { note: "x".repeat(2_000) } })).get("mina")).toBeUndefined();
    });

    it("asks to come back later when this server has no handler for the buttons", async () => {
      const ticket = await PushAnswerTicket.sign(
        { ...claims, buttons: "vote", userId: mina.user.id, sessionId: await sessionOf(mina.user.id) },
        notificationService.jwtSecret,
      );
      expect(await post({ ticket, button: "yes" })).toBe(503);
    });
  });

  /**
   * The recipient gate, read without a push adaptor: with no APNs or firebase credentials a send is a no-op,
   * which would prove nothing about who it would have reached.
   */
  describe("Pictures", () => {
    const png = Uint8Array.fromBase64(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    );
    let notificationService: NotificationService;
    let mina: userSpec.UserAgent;
    beforeAll(async () => {
      notificationService = getLiveService<NotificationService>("notification");
      mina = await userSpec.getUserAgentWithPassword();
      const device = { provider: "fcm", platform: "android", token: "pictured", deviceId: "pictured" } as const;
      await mina.fetch.addNotiDeviceTokenOfSelf({ ...device, updatedAt: dayjs() });
    });
    const store = async (filename: string, mimetype: string) =>
      await notificationService.privFileService.addPrivFileFromStream(
        new Blob([png]).stream(),
        { filename, mimetype, encoding: "7bit" },
        "chat",
      );
    const messageOf = async (payload: object) => {
      const sendEach = spyOn(notificationService.pushNotificationServer, "sendEach");
      await notificationService.push([mina.user.id], { title: "Ann", level: "notice", ...payload });
      const [message] = sendEach.mock.calls.map(([, each]) => each);
      sendEach.mockRestore();
      return message;
    };
    const ask = async (address: string) =>
      await globalThis.fetch(new URL(address, `http://localhost:${process.env.PORT}`));
    const route = `${getApiPrefix()}/notification/pushPicture`;
    const secondsLeft = (address = "") => {
      const [, body = ""] = address.split("/").at(-1)?.split(".") ?? [];
      const { exp } = JSON.parse(Buffer.from(body, "base64url").toString()) as { exp: number };
      return exp - Date.now() / 1000;
    };

    it("shows a private picture at the address the push brings, to anybody who holds it", async () => {
      const photo = await store("lunch.png", "image/png");
      for (const image of [photo, photo.id]) {
        const { imageUrl = "" } = (await messageOf({ image })) ?? {};
        expect(imageUrl).toStartWith(`${route}/`);
        const shown = await ask(imageUrl);
        expect(shown.status).toBe(200);
        expect(shown.headers.get("content-type")).toBe("image/png");
        expect(shown.headers.get("x-content-type-options")).toBe("nosniff");
        expect(shown.headers.get("cache-control")).toBe("private, no-store");
        expect(await shown.bytes()).toEqual(png);
      }
    });

    it("refuses an address that is over, made up, or signed for something else", async () => {
      const photo = await store("lunch.png", "image/png");
      const { jwtSecret } = notificationService;
      const hour = dayjs().add(1, "hour");
      const good = await PushPictureTicket.sign(photo.id, jwtSecret, hour);
      expect((await ask(`${route}/${good}`)).status).toBe(200);
      const answer = { pushId: "p1", userId: photo.id, sessionId: "s1", buttons: "chat", data: {} };
      const [head = "", , seal = ""] = good.split(".");
      const other = Buffer.from(JSON.stringify({ sub: photo.id, exp: hour.unix() + 60 })).toString("base64url");
      for (const ticket of [
        "ticket",
        photo.id,
        await PushPictureTicket.sign(photo.id, jwtSecret, dayjs().subtract(1, "second")),
        await PushPictureTicket.sign(photo.id, "another secret", hour),
        await jwtSign({ sub: photo.id }, jwtSecret, { expiresAt: hour }),
        (await PushAnswerTicket.sign(answer, jwtSecret)) ?? "",
        `${head}.${other}.${seal}`,
        await PushPictureTicket.sign("000000000000000000000000", jwtSecret, hour),
      ])
        expect((await ask(`${route}/${ticket}`)).status).toBe(404);
      expect(await notificationService.isAnswerable(good)).toBe(false);
    });

    it("ends the address with the push, or after a day, and never after seven", async () => {
      const image = await store("lunch.png", "image/png");
      const leftOf = async (payload: object = {}) => secondsLeft((await messageOf({ image, ...payload }))?.imageUrl);
      const [minute, day] = [60, 24 * 60 * 60];
      for (const [left, wanted] of [
        [await leftOf(), day],
        [await leftOf({ expireAt: dayjs().add(10, "minute").toDate() }), 10 * minute],
        [await leftOf({ expireAt: dayjs().add(30, "day").toDate() }), 7 * day],
        [await leftOf({ expireAt: dayjs().subtract(1, "day").toDate() }), minute],
      ] as const)
        expect(Math.abs(left - wanted)).toBeLessThan(5);
    });

    it("takes the storage's own signed address where it signs one short enough for a push", async () => {
      const photo = await store("lunch.png", "image/png");
      const presign = spyOn(notificationService.privFileService.privStorageApi, "presignDownload");
      presign.mockImplementation((path, seconds) => `https://bucket.example/${path}?for=${seconds}`);
      const message = await messageOf({ image: photo, expireAt: dayjs().add(1, "hour").toDate() });
      presign.mockImplementation((path) => `https://bucket.example/${path}?token=${"t".repeat(1_500)}`);
      const short = (await messageOf({ image: photo }))?.imageUrl ?? "";
      presign.mockRestore();
      expect(short).toStartWith(`${route}/`);
      expect((await ask(short)).status).toBe(200);
      expect(message?.imageUrl).toMatch(
        /^https:\/\/bucket\.example\/private\/chat\/default\/\w+\.png\?for=(3600|3599)$/,
      );
    });

    it("sends the push without a picture that is none, or is not there", async () => {
      for (const image of [
        await store("page.svg", "image/svg+xml"),
        await store("page.png", "text/html"),
        "000000000000000000000000",
      ]) {
        const message = await messageOf({ image, imageUrl: "https://example.com/other.png" });
        expect(message?.title).toBe("Ann");
        expect(message?.imageUrl).toBeUndefined();
      }
      const markup = await PushPictureTicket.sign(
        (await store("page.svg", "image/svg+xml")).id,
        notificationService.jwtSecret,
        dayjs().add(1, "hour"),
      );
      expect((await ask(`${route}/${markup}`)).status).toBe(404);
    });

    it("shows nothing any more once the file is gone", async () => {
      const photo = await store("lunch.png", "image/png");
      const { imageUrl = "" } = (await messageOf({ image: photo })) ?? {};
      await notificationService.privFileService.deletePrivFile(photo.id);
      expect((await ask(imageUrl)).status).toBe(404);
    });

    it("hands group, sound and a public picture on as they are", async () => {
      const imageUrl = "https://example.com/a.png";
      expect(await messageOf({ imageUrl, group: "chat-1", sound: "ding" })).toMatchObject({
        imageUrl,
        group: "chat-1",
        sound: "ding",
      });
    });
  });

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
