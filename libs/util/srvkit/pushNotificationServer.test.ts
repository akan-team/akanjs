import { describe, expect, test } from "bun:test";

import { ApnsClient } from "./apnsClient";
import { PushNotificationServer } from "./pushNotificationServer";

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

describe("PushNotificationServer.fcmPayloadOf", () => {
  const sender = { name: "Mina", avatarUrl: "https://example.com/mina.png" };

  test("puts who a message is from before its body, and the sender's picture in place of the app's icon", () => {
    const payload = PushNotificationServer.fcmPayloadOf(
      { title: "Design", body: "Looks good", url: "/chat/1", tag: "chat-1", sender },
      { webIcon: "/icon.png", webBadge: "/badge.png" },
    );
    expect(payload.notification).toEqual({ title: "Design", body: "Mina: Looks good", imageUrl: undefined });
    expect(payload.webpush.notification).toMatchObject({
      body: "Mina: Looks good",
      icon: "https://example.com/mina.png",
      badge: "/badge.png",
    });
    expect(payload.data).toEqual({
      url: "/chat/1",
      tag: "chat-1",
      senderName: "Mina",
      senderAvatarUrl: "https://example.com/mina.png",
    });
  });

  test("leaves a message of nobody's as it was: its body, the app's icon and no data", () => {
    const payload = PushNotificationServer.fcmPayloadOf(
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
    const payload = PushNotificationServer.fcmPayloadOf({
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
    expect(Buffer.byteLength(JSON.stringify(PushNotificationServer.fcmPayloadOf(message)))).toBeLessThan(4_096);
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
    const wordyForFcm = PushNotificationServer.fcmPayloadOf(wordy);
    expect(Buffer.byteLength(JSON.stringify(wordyForFcm))).toBeWithin(4_000, 4_097);
    expect(wordyForFcm.notification.body).toEndWith("가…");
    const crowded = PushNotificationServer.fcmPayloadOf({
      title: "t",
      body: "b".repeat(500),
      data: { x: "y".repeat(5_000) },
    });
    expect<unknown>(crowded.data).toEqual({ x: "y".repeat(5_000) });
    const short = { title: "Notice", body: "🙂".repeat(500) };
    expect(PushNotificationServer.clipped(short)).toEqual(short);
  });
});
