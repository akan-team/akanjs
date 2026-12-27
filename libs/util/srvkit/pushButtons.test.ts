import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { createServer, type Http2Server, type IncomingHttpHeaders, type ServerHttp2Stream } from "node:http2";
import { configureTestEnv } from "akanjs/test";

import { ApnsClient } from "./apnsClient";
import { FcmSender } from "./fcmSender.helper";
import { GoogleAccessToken } from "./googleAccessToken.helper";
import { PushNotificationServer, type PushTarget } from "./pushNotificationServer";
import { SignalTestHarness } from "./signalTestHarness";

configureTestEnv();

const pemOf = (key: KeyObject) => key.export({ type: "pkcs8", format: "pem" }).toString();
const firebase = {
  type: "service_account",
  project_id: "shop",
  private_key_id: "k1",
  private_key: pemOf(generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey),
  client_email: "push@shop.iam.example",
};
const apns = {
  teamId: "TEAM123456",
  keyId: "KEY1234567",
  privateKey: pemOf(generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey),
  bundleId: "com.example.app",
};
const real = { hosts: { ...ApnsClient.hosts }, fcm: FcmSender.origin, oauth: GoogleAccessToken.url };

interface Sent {
  data?: Record<string, string>;
  notification?: { title: string; body: string };
  android?: { priority?: string; ttl?: string; notification?: { channel_id?: string; tag?: string } };
  webpush?: { notification?: object; headers: Record<string, string> };
  aps?: { category?: string; sound?: string; "thread-id"?: string; alert: { body: string } };
}

describe("a push with buttons, a group or a sound, at stand-ins for Apple and Google", () => {
  const sent = new Map<string, Sent>();
  let phones: Http2Server;
  let oauth: Bun.Server<undefined>;
  let server: PushNotificationServer;

  beforeEach(async () => {
    sent.clear();
    phones = createServer();
    phones.on("stream", (stream: ServerHttp2Stream, headers: IncomingHttpHeaders) => {
      let text = "";
      stream.setEncoding("utf8");
      stream.on("data", (chunk: string) => {
        text += chunk;
      });
      stream.on("end", () => {
        const body = JSON.parse(text) as Sent & { message?: Sent & { token: string } };
        const { token, ...message } = body.message ?? {
          token: String(headers[":path"]).split("/").at(-1) ?? "",
          ...body,
        };
        sent.set(token, message);
        stream.respond({ ":status": 200 });
        stream.end("{}");
      });
    });
    await new Promise<void>((resolve) => phones.listen(0, resolve));
    oauth = Bun.serve({ port: 0, fetch: () => Response.json({ access_token: "t1", expires_in: 3_600 }) });
    const origin = `http://localhost:${(phones.address() as { port: number }).port}`;
    Object.assign(ApnsClient.hosts, { production: origin, sandbox: origin });
    Object.assign(FcmSender, { origin });
    Object.assign(GoogleAccessToken, { url: `http://localhost:${oauth.port}/token` });
    spyOn(SignalTestHarness, "isRunning").mockReturnValue(false);
    const logger = { info: () => undefined, warn: () => undefined, debug: () => undefined };
    server = Object.assign(new PushNotificationServer(), { firebase, apns, webIcon: "/icon.png", logger });
    await server.onInit();
  });
  afterEach(async () => {
    await server.onDestroy();
    mock.restore();
    Object.assign(ApnsClient.hosts, real.hosts);
    Object.assign(FcmSender, { origin: real.fcm });
    Object.assign(GoogleAccessToken, { url: real.oauth });
    phones.close();
    await oauth.stop(true);
  });

  const push = {
    title: "Mina",
    body: 'She said "look"',
    url: "/chat/1",
    tag: "chat-1",
    imageUrl: "https://example.com/a.png",
    data: { chatId: "1" },
  };
  const draws = ["buttons:chat"];
  const old: PushTarget[] = [
    { token: "old-iphone", provider: "apns", platform: "ios" },
    { token: "old-android", provider: "fcm", platform: "android" },
    { token: "old-browser", provider: "fcm", platform: "web", draws: [] },
    { token: "other-buttons", provider: "fcm", platform: "android", draws: ["buttons:vote"] },
  ];

  test("a device that did not say it draws them gets the push it always got", async () => {
    await server.sendEach(old, push);
    const before = new Map(sent);
    sent.clear();
    const result = await server.sendEach(old, { ...push, buttons: "chat" });
    expect(result).toEqual({ successCount: 4, failureCount: 0, invalidTokens: [] });
    expect(sent.size).toBe(4);
    expect([...sent].toSorted()).toEqual([...before].toSorted());
    expect(sent.get("old-android")?.notification).toMatchObject({ title: "Mina" });
  });

  test("an Android app that draws them gets data alone, at the priority Google gives a notice", async () => {
    const expireAt = new Date(Date.now() + 60_000);
    await server.sendEach([...old, { token: "android", provider: "fcm", platform: "android", draws }], {
      ...push,
      buttons: "chat",
      expireAt,
    });
    const { data, android, ...rest } = sent.get("android") ?? {};
    expect(rest).toEqual({});
    expect(android).toEqual({ priority: "high", ttl: expect.stringMatching(/^(59|60)(\.\d+)?s$/) });
    const { "akan.push": drawn = "", ...own } = data ?? {};
    expect(own).toEqual({ chatId: "1", url: "/chat/1", tag: "chat-1" });
    expect(JSON.parse(drawn)).toEqual({
      title: "Mina",
      body: 'She said "look"',
      image: "https://example.com/a.png",
      tag: "chat-1",
      buttons: "chat",
    });
    expect(sent.get("old-android")?.notification).toMatchObject({ title: "Mina" });
  });

  test("a browser gets what a page or a worker from before the buttons draws too: title, body and address", async () => {
    await server.sendEach([{ token: "browser", provider: "fcm", platform: "web", draws }], {
      ...push,
      webUrl: "https://shop.example/chat/1",
      buttons: "chat",
    });
    const { data, webpush, ...rest } = sent.get("browser") ?? {};
    expect(rest).toEqual({});
    expect(webpush).toEqual({ headers: { TTL: "86400" } });
    expect(data).toEqual({
      chatId: "1",
      url: "https://shop.example/chat/1",
      tag: "chat-1",
      title: "Mina",
      body: 'She said "look"',
      image: "https://example.com/a.png",
      icon: "/icon.png",
      buttons: "chat",
    });
  });

  test("the app's own key of a name the browser draws by is not drawn, and a phone's page still hears of it", () => {
    const own = {
      chatId: "1",
      title: "t",
      body: "b",
      image: "/i.png",
      icon: "/j.png",
      badge: "3",
      tag: "g",
      buttons: "x",
    };
    const message = { title: "Mina", body: "Hi", buttons: "chat", data: own };
    const browser = PushNotificationServer.buildDrawnFcmPayload(message, { isBrowser: true });
    expect(browser.data).toEqual({ chatId: "1", title: "Mina", body: "Hi", buttons: "chat" });
    const phone = PushNotificationServer.buildDrawnFcmPayload(message, { isBrowser: false });
    expect(phone.data).toMatchObject(own);
  });

  test("an iPhone gets the category its app registered", async () => {
    await server.sendEach([{ token: "iphone", provider: "apns", platform: "ios", draws }, ...old], {
      ...push,
      buttons: "chat",
    });
    expect(sent.get("iphone")?.aps?.category).toBe("akan.push.chat");
    expect(sent.get("old-iphone")?.aps).not.toHaveProperty("category");
    const { category: _, ...aps } = sent.get("iphone")?.aps ?? {};
    expect(aps).toEqual(sent.get("old-iphone")?.aps ?? {});
  });

  test("each device that answers itself gets its own ticket, and one that only draws the buttons gets none", async () => {
    const ticketOf = (name: string) => `${name}.${"t".repeat(300)}`;
    const answering = [
      { token: "android-1", provider: "fcm", platform: "android" },
      { token: "android-2", provider: "fcm", platform: "android" },
      { token: "browser", provider: "fcm", platform: "web" },
      { token: "iphone", provider: "apns", platform: "ios" },
    ] as const;
    const drawing: PushTarget[] = [
      { token: "android-draws", provider: "fcm", platform: "android", draws },
      { token: "iphone-draws", provider: "apns", platform: "ios", draws },
    ];
    const targets = answering.map((each) => ({ ...each, draws: ["answers", ...draws], ticket: ticketOf(each.token) }));
    await server.sendEach([...targets, ...drawing, ...old], { ...push, buttons: "chat" });
    const wordOf = (token: string): { ticket?: string; category?: string } => {
      const { data, aps } = sent.get(token) ?? {};
      return { ticket: data?.["akan.ticket"] ?? (sent.get(token) as never)?.["akan.ticket"], category: aps?.category };
    };
    for (const { token, provider } of answering)
      expect(wordOf(token)).toEqual({
        ticket: ticketOf(token),
        category: provider === "apns" ? "akan.answer.chat" : undefined,
      });
    expect(wordOf("android-draws")).toEqual({ ticket: undefined, category: undefined });
    expect(wordOf("iphone-draws")).toEqual({ ticket: undefined, category: "akan.push.chat" });
    for (const { token } of old) expect(JSON.stringify(sent.get(token))).not.toMatch(/akan\.(ticket|push|answer)/);
  });

  test("a long text makes room for the ticket at both services", async () => {
    const body = '"가\n'.repeat(700);
    const ticket = "t".repeat(1_200);
    const answers = { draws: ["answers", ...draws], ticket };
    const targets: PushTarget[] = [
      { token: "android", provider: "fcm", platform: "android", ...answers },
      { token: "browser", provider: "fcm", platform: "web", ...answers },
      { token: "iphone", provider: "apns", platform: "ios", ...answers },
    ];
    const data = { note: "n".repeat(900) };
    await server.sendEach(targets, { ...push, title: "제목".repeat(60), body, buttons: "chat", data });
    for (const { token } of targets) {
      const { android: _, webpush: __, ...told } = sent.get(token) ?? {};
      expect(JSON.stringify(told)).toContain(ticket);
      expect(Buffer.byteLength(JSON.stringify(told))).toBeLessThanOrEqual(4_096);
      expect(JSON.stringify(told)).toContain("…");
    }
  });

  test("a group reaches the Android apps that draw one, and every iPhone; any other device gets the push it always got", async () => {
    const targets: PushTarget[] = [
      { token: "android", provider: "fcm", platform: "android", draws: ["group"] },
      { token: "android-both", provider: "fcm", platform: "android", draws: ["group", ...draws] },
      { token: "android-buttons", provider: "fcm", platform: "android", draws },
      { token: "browser", provider: "fcm", platform: "web", draws },
      ...old,
    ];
    await server.sendEach(old, push);
    const before = new Map(sent);
    sent.clear();
    const result = await server.sendEach(targets, { ...push, group: "chats" });
    expect(result).toEqual({ successCount: 8, failureCount: 0, invalidTokens: [] });
    for (const token of ["old-android", "old-browser", "other-buttons"])
      expect(sent.get(token)).toEqual(before.get(token) ?? {});
    expect(sent.get("browser")).toEqual(before.get("old-browser") ?? {});
    expect(sent.get("android-buttons")?.notification).toMatchObject({ title: "Mina" });
    expect(sent.get("old-iphone")?.aps?.["thread-id"]).toBe("chats");
    expect(before.get("old-iphone")?.aps?.["thread-id"]).toBe("chat-1");
    for (const token of ["android", "android-both"]) {
      const { data, notification, android } = sent.get(token) ?? {};
      expect(notification).toBeUndefined();
      expect(android).toEqual({ priority: "high" });
      expect(JSON.parse(data?.["akan.push"] ?? "")).toEqual({
        title: "Mina",
        body: 'She said "look"',
        image: "https://example.com/a.png",
        tag: "chat-1",
        group: "chats",
      });
    }
    await server.sendEach(targets, { ...push, group: "chats", buttons: "chat" });
    expect(JSON.parse(sent.get("android-both")?.data?.["akan.push"] ?? "")).toMatchObject({
      group: "chats",
      buttons: "chat",
    });
    const grouped = JSON.parse(sent.get("android")?.data?.["akan.push"] ?? "") as object;
    expect(grouped).toMatchObject({ group: "chats" });
    expect(grouped).not.toHaveProperty("buttons");
  });

  test("a picture whose address leaves no room for the push stays behind, and the text arrives whole", async () => {
    const targets: PushTarget[] = [
      { token: "android", provider: "fcm", platform: "android", draws: ["group", ...draws] },
      ...old,
    ];
    const signed = (chars: number) => `https://bucket.example/a.png?signature=${"s".repeat(chars)}`;
    const body = "The order is on its way.";
    for (const [chars, told] of [
      [500, true],
      [1_500, false],
      [6_000, false],
    ] as const) {
      const message = { ...push, body, group: "chats", imageUrl: signed(chars) };
      await server.sendEach(targets, message);
      for (const { token } of targets) {
        const text = JSON.stringify(sent.get(token));
        expect(Buffer.byteLength(text)).toBeLessThanOrEqual(4_096);
        expect(text).toContain(body);
      }
      expect(JSON.stringify(sent.get("old-android")).includes("bucket.example")).toBe(told);
    }
  });

  test("a sound is named the way each system finds it, and an Android app that knows none is told of none", async () => {
    const told = ["sounds", "group", ...draws];
    const hearing: PushTarget = { token: "android", provider: "fcm", platform: "android", draws: told };
    const answering: PushTarget = { token: "answers", provider: "fcm", platform: "android", draws };
    await server.sendEach(old, push);
    const before = new Map(sent);
    sent.clear();
    const result = await server.sendEach([hearing, answering, ...old], { ...push, sound: "ding" });
    expect(result).toEqual({ successCount: 6, failureCount: 0, invalidTokens: [] });
    expect(sent.get("old-iphone")?.aps).toEqual({ ...before.get("old-iphone")?.aps, sound: "ding.wav" } as never);
    expect(before.get("old-iphone")?.aps?.sound).toBe("default");
    for (const token of ["old-android", "old-browser", "other-buttons"])
      expect(sent.get(token)).toEqual(before.get(token) ?? {});
    expect(sent.get("answers")).toEqual(before.get("old-android") ?? {});
    expect(sent.get("android")?.android?.notification).toEqual({
      ...before.get("old-android")?.android?.notification,
      channel_id: "akan.sound.ding",
    });
    await server.sendEach([hearing, answering], { ...push, sound: "ding", buttons: "chat" });
    const drawnOn = (token: string) => JSON.parse(sent.get(token)?.data?.["akan.push"] ?? "") as object;
    expect(drawnOn("android")).toMatchObject({ channel: "akan.sound.ding", buttons: "chat" });
    expect(drawnOn("answers")).not.toHaveProperty("channel");
  });

  test("beside the app's own data a long text is cut for an iPhone too, which Apple would refuse whole", async () => {
    const message = {
      ...push,
      title: "주문하신 상품이 도착했어요 ".repeat(10),
      body: "お届けの内容をご確認ください。".repeat(50),
      data: { chatId: "1", note: "x".repeat(2_400) },
    };
    await server.sendEach([{ token: "iphone", provider: "apns", platform: "ios", draws }, ...old], message);
    for (const token of ["iphone", "old-android"])
      expect(Buffer.byteLength(JSON.stringify(sent.get(token)))).toBeLessThanOrEqual(4_096);
    const { aps, ...own } = sent.get("iphone") ?? {};
    expect(own).toMatchObject(message.data);
    expect(aps?.alert.body).toMatch(/^お届け.+…$/);
  });

  test("a long text is cut until Google takes it, and stays readable for the app", () => {
    for (const isBrowser of [true, false]) {
      const body = '"가\n'.repeat(700);
      const payload = PushNotificationServer.buildDrawnFcmPayload({ ...push, body, buttons: "chat" }, { isBrowser });
      expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThanOrEqual(4_096);
      const text = isBrowser
        ? payload.data?.body
        : (JSON.parse(payload.data?.["akan.push"] ?? "") as Sent & typeof push).body;
      expect(text?.endsWith("…")).toBe(true);
    }
  });
});
