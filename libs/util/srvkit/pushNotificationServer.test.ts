import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as base from "akanjs/base";

import { ApnsClient } from "./apnsClient";
import { PushNotificationServer, type PushTarget } from "./pushNotificationServer";
import { SignalTestHarness } from "./signalTestHarness";

const ok = { success: true };
const failed = (code: string) => ({ success: false, error: { code } });

describe("PushNotificationServer.classifyFcmBatch", () => {
  test("keeps every token when the whole batch fails with invalid-argument, because the payload is the suspect", () => {
    const batch = ["a", "b", "c"];
    const responses = batch.map(() => failed("messaging/invalid-argument"));
    const { goneTokens, failureCounts } = PushNotificationServer.classifyFcmBatch(batch, responses);
    expect(goneTokens).toEqual([]);
    expect(Object.fromEntries(failureCounts)).toEqual({ "messaging/invalid-argument": 3 });
  });

  test("drops an invalid-argument token once another token in the same batch succeeded", () => {
    const { goneTokens, failureCounts } = PushNotificationServer.classifyFcmBatch(
      ["a", "b"],
      [ok, failed("messaging/invalid-argument")],
    );
    expect(goneTokens).toEqual(["b"]);
    expect(failureCounts.size).toBe(0);
  });

  test("always drops unregistered and invalid registration tokens", () => {
    const { goneTokens } = PushNotificationServer.classifyFcmBatch(
      ["a", "b"],
      [failed("messaging/registration-token-not-registered"), failed("messaging/invalid-registration-token")],
    );
    expect(goneTokens).toEqual(["a", "b"]);
  });

  test("keeps tokens that failed for a transient or credential reason and counts them per code", () => {
    const { goneTokens, failureCounts } = PushNotificationServer.classifyFcmBatch(
      ["a", "b", "c", "d"],
      [
        ok,
        failed("messaging/internal-error"),
        failed("messaging/internal-error"),
        failed("messaging/mismatched-credential"),
      ],
    );
    expect(goneTokens).toEqual([]);
    expect(Object.fromEntries(failureCounts)).toEqual({
      "messaging/internal-error": 2,
      "messaging/mismatched-credential": 1,
    });
  });
});

describe("PushNotificationServer.failuresOf", () => {
  test("says each code's count and its first reason, short and without the phone's token", () => {
    const responses = ["Invalid JWT Signature.", "another", `phone-1 ${"x".repeat(300)}`].map((message, idx) => ({
      success: false,
      error: { code: idx < 2 ? "app/invalid-credential" : "messaging/unknown-error", message },
    }));
    const batch = ["phone-3", "phone-2", "phone-1", "phone-0"];
    const { failureCounts, reasons } = PushNotificationServer.classifyFcmBatch(batch, [
      ...responses,
      failed("app/unsent"),
    ]);
    expect(PushNotificationServer.failuresOf(failureCounts, reasons)).toBe(
      `app/invalid-credential x2 (Invalid JWT Signature.), messaging/unknown-error x1 (<token> ${"x".repeat(191)}…), app/unsent x1`,
    );
  });
});

describe("PushNotificationServer.silentFcmPayloadOf", () => {
  test("carries data and no notice, at the priority Android gives a message its user does not see", () => {
    expect(PushNotificationServer.silentFcmPayloadOf({ data: { kind: "sync" } })).toEqual({
      data: { kind: "sync" },
      android: { priority: "normal" },
    });
    const { android } = PushNotificationServer.silentFcmPayloadOf({ data: {}, tag: "sync", expireAt: new Date(0) });
    expect(android).toEqual({ priority: "normal", ttl: 1_000, collapseKey: "sync" });
  });
});

describe("PushNotificationServer.sendSilent", () => {
  afterEach(() => mock.restore());

  test("goes to phones alone: a browser and a desktop app count neither as sent nor as failed", async () => {
    spyOn(SignalTestHarness, "isRunning").mockReturnValue(true);
    const server = Object.assign(new PushNotificationServer(), { logger: { debug: () => undefined } });
    const targets: PushTarget[] = [
      { token: "iphone", provider: "apns", platform: "ios" },
      { token: "android", provider: "fcm" },
      { token: "browser", provider: "fcm", platform: "web" },
      { token: "mac", provider: "akan", platform: "macos" },
    ];
    expect(await server.sendSilent(targets, { data: { kind: "sync" } })).toEqual({
      successCount: 2,
      failureCount: 0,
      invalidTokens: [],
    });
  });
});

describe("PushNotificationServer.webUrlOf", () => {
  test("puts an app path on the primary origin", () => {
    expect(PushNotificationServer.webUrlOf("/avatar/a.png?t=1", "https://koyo.example")).toBe(
      "https://koyo.example/avatar/a.png?t=1",
    );
  });

  test("leaves a path relative without an origin, as on a developer's machine", () => {
    expect(PushNotificationServer.webUrlOf("/a.png", null)).toBe("/a.png");
  });

  test("leaves an absolute or protocol-relative url and a missing one as they are", () => {
    expect(PushNotificationServer.webUrlOf("https://example.com/x", "https://koyo.example")).toBe(
      "https://example.com/x",
    );
    expect(PushNotificationServer.webUrlOf("//example.com/x", "https://koyo.example")).toBe("//example.com/x");
    expect(PushNotificationServer.webUrlOf(undefined, "https://koyo.example")).toBeUndefined();
  });
});

describe("PushNotificationServer.onInit", () => {
  const apns = { teamId: "TEAM", keyId: "KEY", privateKey: "PEM", bundleId: "com.example.app" };
  afterEach(() => mock.restore());

  const warningsAt = async (environment: "main" | "debug", credentials: object | undefined) => {
    spyOn(base, "getEnv").mockReturnValue({ environment } as ReturnType<typeof base.getEnv>);
    const warnings: string[] = [];
    const logger = { warn: (line: string) => void warnings.push(line) };
    await Object.assign(new PushNotificationServer(), { apns: credentials, firebase: undefined, logger }).onInit();
    return warnings;
  };

  test("says on a server other than main that its pushes go to both of Apple's environments", async () => {
    expect(await warningsAt("debug", apns)).toEqual([expect.stringContaining("pushNoti.apns.environment")]);
    expect(await warningsAt("debug", { ...apns, environment: "sandbox" })).toEqual([]);
    expect(await warningsAt("debug", undefined)).toEqual([]);
    expect(await warningsAt("main", apns)).toEqual([]);
  });
});

describe("PushNotificationServer.sendEach", () => {
  test("leaves a desktop's token to NotificationService.push() and drops none", async () => {
    const running = spyOn(SignalTestHarness, "isRunning").mockReturnValue(false);
    const env = spyOn(base, "getEnv").mockReturnValue({ operationMode: "local" } as never);
    const warn = mock((_line: string) => undefined);
    const logger = { info: () => undefined, warn };
    const server = Object.assign(new PushNotificationServer(), { apns: undefined, firebase: undefined, logger });
    const result = await server.sendEach([{ provider: "akan", token: "a".repeat(64) }], { title: "t", body: "b" });
    running.mockRestore();
    env.mockRestore();
    expect(result).toEqual({ successCount: 0, failureCount: 1, invalidTokens: [] });
    expect(warn.mock.calls).toEqual([["Skipped 1 desktops: only NotificationService.push() reaches them."]]);
  });
});

describe("PushNotificationServer.buildFcmPayload", () => {
  const sender = { name: "Mina", avatarUrl: "https://example.com/mina.png" };

  test("puts who a message is from before its body, and the sender's picture in place of the app's icon", () => {
    const payload = PushNotificationServer.buildFcmPayload(
      { title: "Design", body: "Looks good", url: "/chat/1", tag: "chat-1", sender },
      { webIcon: "/icon.png", webBadge: "/badge.png" },
    );
    const imageUrl = "https://example.com/mina.png";
    expect(payload.notification).toEqual({ title: "Design", body: "Mina: Looks good", imageUrl });
    expect(payload.webpush.notification).toMatchObject({
      body: "Mina: Looks good",
      icon: "https://example.com/mina.png",
      badge: "/badge.png",
    });
    expect(payload.data).toEqual({
      url: "/chat/1",
      tag: "chat-1",
      subtitle: "Mina",
      rawBody: "Looks good",
      senderName: "Mina",
      senderAvatarUrl: "https://example.com/mina.png",
    });
  });

  test("leaves a message of nobody's as it was: its body, the app's icon and no data", () => {
    const payload = PushNotificationServer.buildFcmPayload(
      { title: "New sign-in", body: "Mac" },
      { webIcon: "/icon.png" },
    );
    expect(payload.notification.body).toBe("Mac");
    expect(payload.webpush.notification.icon).toBe("/icon.png");
    expect(payload).not.toHaveProperty("data");
    expect(payload.android).not.toHaveProperty("ttl");
    expect(payload.webpush.headers.TTL).toBe("86400");
  });

  test("lets Android and the web drop a push that is out of date", () => {
    const payload = PushNotificationServer.buildFcmPayload({
      title: "Meeting",
      body: "Starts in ten minutes",
      expireAt: new Date(Date.now() + 600_000),
    });
    expect(payload.android.ttl).toBeWithin(590_000, 600_001);
    expect(Number(payload.webpush.headers.TTL)).toBeWithin(590, 601);
  });

  test("keeps a long text within the 4 KB Apple and Google take", () => {
    const message = PushNotificationServer.clipped({ title: "Notice", body: "가".repeat(5_000), url: "/notice/1" });
    expect(Buffer.byteLength(JSON.stringify(ApnsClient.payloadOf(message)))).toBeLessThan(4_096);
    expect(Buffer.byteLength(JSON.stringify(PushNotificationServer.buildFcmPayload(message)))).toBeLessThan(4_096);
    expect(message.body).toEndWith("가…");
    const wordy = PushNotificationServer.clipped({
      title: "제목".repeat(400),
      subtitle: "부제".repeat(400),
      body: "가".repeat(5_000),
      sender: { name: "이름".repeat(400) },
      url: "/notice/1",
      tag: "notice-1",
    });
    expect([wordy.title, wordy.subtitle, wordy.sender?.name].map((text) => text?.length)).toEqual([100, 100, 100]);
    expect(wordy.title).toEndWith("제…");
    expect(Buffer.byteLength(JSON.stringify(ApnsClient.payloadOf(wordy)))).toBeLessThan(4_096);
    const wordyForFcm = PushNotificationServer.buildFcmPayload(wordy);
    expect(Buffer.byteLength(JSON.stringify(wordyForFcm))).toBeWithin(4_000, 4_097);
    expect(wordyForFcm.notification.body).toEndWith("가…");
    const crowded = PushNotificationServer.buildFcmPayload({
      title: "t",
      body: "b".repeat(500),
      data: { x: "y".repeat(5_000) },
    });
    expect<unknown>(crowded.data).toEqual({ x: "y".repeat(5_000) });
    const short = { title: "Notice", body: "🙂".repeat(500) };
    expect(PushNotificationServer.clipped(short)).toEqual(short);
  });

  test("maps sender avatar, subtitle, and conversationTitle into FCM data, Android imageUrl, and WebPush icon", () => {
    const payload = PushNotificationServer.buildFcmPayload(
      {
        title: "마케팅",
        subtitle: "ann",
        body: "@도우미",
        url: "/channel/c1",
        tag: "channel:c1",
        conversationTitle: "마케팅",
        sender: {
          id: "user:u1",
          name: "ann",
          avatarUrl: "/notice-avatar/initial/62.png?t=1",
          kind: "user",
        },
      },
      { origin: "https://koyo.example", webIcon: "/office-app-icon.png", webBadge: "/push-badge-96x96.png" },
    );

    expect(payload.notification).toEqual({
      title: "마케팅",
      body: "ann: @도우미",
      imageUrl: "https://koyo.example/notice-avatar/initial/62.png?t=1",
    });
    expect(payload.webpush.notification.icon).toBe("https://koyo.example/notice-avatar/initial/62.png?t=1");
    expect(payload.webpush.notification.body).toBe("ann: @도우미");
    expect(payload.data).toMatchObject({
      url: "/channel/c1",
      tag: "channel:c1",
      subtitle: "ann",
      conversationTitle: "마케팅",
      rawBody: "@도우미",
      senderId: "user:u1",
      senderName: "ann",
      senderAvatarUrl: "https://koyo.example/notice-avatar/initial/62.png?t=1",
      senderKind: "user",
    });
  });

  test("sends a browser to the address the sender names, and the phone app to the path alone", () => {
    const payload = PushNotificationServer.buildFcmPayload(
      { title: "", body: "", url: "/channel/c1?org=a", webUrl: "https://a.koyo.example/channel/c1" },
      { origin: "https://koyo.example" },
    );
    expect(payload.webpush.data?.url).toBe("https://a.koyo.example/channel/c1");
    expect(payload.data?.url).toBe("/channel/c1?org=a");
  });

  test("leaves a path to the browser as it is, to open on the host it subscribed on", () => {
    const payload = PushNotificationServer.buildFcmPayload(
      { title: "", body: "", url: "/channel/c1" },
      { origin: "https://koyo.example" },
    );
    expect(payload.webpush).not.toHaveProperty("data");
    expect(payload.data?.url).toBe("/channel/c1");
  });

  test("hands Google a picture with a host alone, and the browser one of its own site too", () => {
    const payload = PushNotificationServer.buildFcmPayload({
      title: "",
      body: "",
      sender: { name: "Mina", avatarUrl: "/avatar/mina.png" },
    });
    expect([payload.notification.imageUrl, payload.android.notification.imageUrl]).toEqual([undefined, undefined]);
    expect(payload.webpush.notification.icon).toBe("/avatar/mina.png");
  });
});
