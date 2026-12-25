import { afterEach, describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import {
  constants,
  createServer,
  type Http2Server,
  type IncomingHttpHeaders,
  type OutgoingHttpHeaders,
  type ServerHttp2Stream,
} from "node:http2";
import { jwtVerify } from "jose";
import { FcmClient } from "./fcmClient";
import { FcmSender } from "./fcmSender.helper";
import { PushNotificationServer } from "./pushNotificationServer";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const account = {
  project_id: "shop",
  client_email: "push@shop.iam.example",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString().replaceAll("\n", "\\n"),
};
const payload = PushNotificationServer.buildFcmPayload({
  title: "New reply",
  body: "Mina answered",
  imageUrl: "https://example.com/a.png",
  url: "/chat/1",
  tag: "chat-1",
});

const servers: (Http2Server | Bun.Server<undefined>)[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) "stop" in server ? server.stop(true) : server.close();
});

interface Answer {
  status: number;
  headers?: OutgoingHttpHeaders;
  body?: unknown;
}
const refusal = (status: number, name: string, errorCode?: string, headers?: OutgoingHttpHeaders): Answer => ({
  status,
  headers,
  body: {
    error: {
      code: status,
      message: `said ${name}`,
      status: name,
      details: errorCode && [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode }],
    },
  },
});

//? Google's two addresses over cleartext: `answer` picks what each phone gets, and `null` leaves it to the stream.
const google = async (
  answer: (token: string, stream: ServerHttp2Stream) => Answer | null = () => ({ status: 200, body: { name: "m" } }),
  tokenAnswer: () => Response = () => Response.json({ access_token: "t1", expires_in: 3_600 }),
) => {
  const received: { headers: IncomingHttpHeaders; text: string; message: Record<string, unknown> }[] = [];
  const assertions: string[] = [];
  let sessionNum = 0;
  const fcm = createServer();
  fcm.on("session", () => {
    sessionNum += 1;
  });
  fcm.on("stream", (stream: ServerHttp2Stream, headers: IncomingHttpHeaders) => {
    let text = "";
    stream.on("error", () => undefined);
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
      text += chunk;
    });
    stream.on("end", () => {
      const { message } = JSON.parse(text) as { message: Record<string, unknown> };
      received.push({ headers, text, message });
      const picked = answer(String(message.token), stream);
      if (!picked) return;
      stream.respond({ ":status": picked.status, ...picked.headers });
      stream.end(typeof picked.body === "string" ? picked.body : JSON.stringify(picked.body ?? {}));
    });
  });
  await new Promise<void>((resolve) => fcm.listen(0, resolve));
  const oauth = Bun.serve({
    port: 0,
    fetch: async (request) => {
      assertions.push(String(new URLSearchParams(await request.text()).get("assertion")));
      return tokenAnswer();
    },
  });
  servers.push(fcm, oauth);
  return {
    at: {
      origin: `http://localhost:${(fcm.address() as { port: number }).port}`,
      tokenUrl: `http://localhost:${oauth.port}/token`,
    },
    received,
    assertions,
    sessionNum: () => sessionNum,
  };
};

describe("FcmSender", () => {
  test("sends each phone FCM's own names, on one connection, under one access token", async () => {
    const { at, received, assertions, sessionNum } = await google();
    const sender = new FcmSender(account, at);
    const tokens = Array.from({ length: 250 }, (_, idx) => `phone-${idx}`);
    const responses = await sender.send(tokens, payload);
    expect(responses.every(({ success }) => success)).toBe(true);
    expect(received.map(({ message }) => message.token).toSorted()).toEqual(tokens.toSorted());
    expect(sessionNum()).toBe(1);
    expect(received[0]?.headers).toMatchObject({
      ":path": "/v1/projects/shop/messages:send",
      authorization: "Bearer t1",
    });
    expect(received[0]?.message).toEqual({
      token: "phone-0",
      notification: { title: "New reply", body: "Mina answered", image: "https://example.com/a.png" },
      android: {
        notification: {
          sound: "default",
          tag: "chat-1",
          image: "https://example.com/a.png",
          default_sound: true,
          default_vibrate_timings: true,
          default_light_settings: true,
        },
      },
      webpush: {
        notification: {
          title: "New reply",
          body: "Mina answered",
          image: "https://example.com/a.png",
          tag: "chat-1",
          renotify: true,
        },
        headers: { TTL: "86400" },
      },
      data: { url: "/chat/1", tag: "chat-1" },
      fcmOptions: {},
    });
    await sender.send(["again"], payload);
    expect(assertions).toHaveLength(1);
    const { payload: claims } = await jwtVerify(String(assertions[0]), publicKey, { audience: at.tokenUrl });
    expect(claims).toMatchObject({ iss: "push@shop.iam.example", scope: FcmSender.scope });
    expect(Number(claims.exp) - Number(claims.iat)).toBe(3_600);
  });

  test("writes the very bytes firebase-admin 13.10.0 wrote for the same message", async () => {
    const { at, received } = await google();
    const { android, ...rest } = PushNotificationServer.buildFcmPayload(
      { title: "새 답글", body: '네 "그림"', url: "/p", tag: "p", badge: 0, imageUrl: "https://example.com/a.png" },
      { webIcon: "/icon.png" },
    );
    await new FcmSender(account, at).send(["phone"], { ...rest, android: { ttl: 3_500, ...android } });
    expect(received[0]?.headers["content-type"]).toBe("application/json;charset=utf-8");
    expect(received[0]?.text).toBe(
      '{"message":{"token":"phone","android":{"ttl":"3.500000000s","notification":{"sound":"default","tag":"p","image":"https://example.com/a.png","default_vibrate_timings":true,"default_sound":true,"default_light_settings":true}},"data":{"url":"/p","tag":"p","badgeCount":"0"},"notification":{"title":"새 답글","body":"네 \\"그림\\"","image":"https://example.com/a.png"},"webpush":{"notification":{"title":"새 답글","body":"네 \\"그림\\"","image":"https://example.com/a.png","icon":"/icon.png","tag":"p","renotify":true},"headers":{"TTL":"86400"}},"fcmOptions":{}}}',
    );
  });

  test("writes the very bytes firebase-admin 13.10.0 wrote for a silent push", async () => {
    const { at, received } = await google();
    const silent = PushNotificationServer.silentFcmPayloadOf({ data: { kind: "sync" }, tag: "sync" });
    await new FcmSender(account, at).send(["phone"], { ...silent, android: { ...silent.android, ttl: 60_000 } });
    expect(received[0]?.message).toEqual({
      token: "phone",
      android: { priority: "normal", ttl: "60s", collapse_key: "sync" },
      data: { kind: "sync" },
    });
  });

  test("answers each phone in its place with the names firebase-admin gave", async () => {
    const answers: { [token: string]: Answer } = {
      gone: refusal(404, "NOT_FOUND", "UNREGISTERED"),
      bad: refusal(400, "INVALID_ARGUMENT"),
      busy: refusal(503, "UNAVAILABLE", "UNAVAILABLE", { "retry-after": "7" }),
      other: refusal(403, "PERMISSION_DENIED", "SENDER_ID_MISMATCH"),
      often: refusal(429, "RESOURCE_EXHAUSTED", "QUOTA_EXCEEDED"),
      proxy: { status: 500, body: "<html>upstream</html>" },
      balancer: { status: 503, headers: { "retry-after": "30" }, body: "no healthy upstream" },
      odd: { status: 418, body: "teapot" },
      nowhere: refusal(404, "NOT_FOUND"),
    };
    const { at } = await google((token) => answers[token] ?? { status: 200, body: { name: "m" } });
    const responses = await new FcmSender(account, at).send(["ok", ...Object.keys(answers)], payload);
    expect(responses.map(({ success, error }) => (success ? "sent" : error?.code))).toEqual([
      "sent",
      "messaging/registration-token-not-registered",
      "messaging/invalid-argument",
      "messaging/server-unavailable",
      "messaging/mismatched-credential",
      "messaging/message-rate-exceeded",
      "messaging/internal-error",
      "messaging/server-unavailable",
      "messaging/unknown-error",
      "messaging/unknown-error",
    ]);
    expect(responses.map(({ error }) => error?.retryAfterMs)).toEqual([
      undefined,
      undefined,
      undefined,
      7_000,
      ...Array(3).fill(undefined),
      30_000,
      undefined,
      undefined,
    ]);
  });

  test("a 404 that names no phone removes none", async () => {
    const { at } = await google(() => refusal(404, "NOT_FOUND"));
    const tokens = Array.from({ length: 300 }, (_, idx) => `phone-${idx}`);
    const responses = await new FcmSender(account, at).send(tokens, payload);
    const { goneTokens, failureCounts } = PushNotificationServer.classifyFcmBatch(tokens, responses);
    expect([goneTokens, ...failureCounts]).toEqual([[], ["messaging/unknown-error", 300]]);
  });

  test("asks no further on a line that answers nobody, and goes on beside one phone without an answer", async () => {
    const tokens = Array.from({ length: 400 }, (_, idx) => `phone-${idx}`);
    const codesOf = async (at: { origin: string; tokenUrl: string }) => {
      const responses = await new FcmSender(account, { ...at, requestTimeoutMs: 400 }).send(tokens, payload);
      return Object.fromEntries(
        [...Map.groupBy(responses, ({ error }) => error?.code ?? "sent")].map(([code, { length }]) => [code, length]),
      );
    };
    const dead = await google(() => null);
    expect(await codesOf(dead.at)).toEqual({ [FcmClient.slowCode]: 100, [FcmClient.unsentCode]: 300 });
    expect(dead.received).toHaveLength(100);
    const slow = await google((token, stream) => {
      if (token === "phone-0") return null;
      setTimeout(() => {
        stream.respond({ ":status": 200 });
        stream.end("{}");
      }, 150);
      return null;
    });
    expect(await codesOf(slow.at)).toEqual({ [FcmClient.slowCode]: 1, sent: 399 });
  });

  test("tells a push FCM never had from one it may have", async () => {
    const { at } = await google((token, stream) => {
      if (token === "refused") stream.close(constants.NGHTTP2_REFUSED_STREAM);
      else if (token === "cut") stream.session?.destroy();
      return null;
    });
    const sender = new FcmSender(account, { ...at, requestTimeoutMs: 100 });
    const codeOf = async (token: string, from = sender) => (await from.send([token], payload))[0]?.error?.code;
    expect(await codeOf("refused")).toBe(FcmClient.unsentCode);
    expect(await codeOf("cut")).toBe(FcmClient.cutCode);
    expect(await codeOf("silent")).toBe(FcmClient.slowCode);
    const nowhere = new FcmSender(account, { ...at, origin: "http://localhost:1" });
    expect(await codeOf("a", nowhere)).toBe(FcmClient.unsentCode);
  });

  test("asks for an access token again after a refusal, and tells a refused key from a line that is down", async () => {
    const tokenAnswers = [
      () => new Response("down", { status: 503 }),
      () => Response.json({ error: "invalid_grant", error_description: "Invalid JWT Signature." }, { status: 400 }),
    ];
    const { at, assertions } = await google(
      (token) => (token === "stale" ? refusal(401, "UNAUTHENTICATED") : { status: 200, body: { name: "m" } }),
      () => tokenAnswers.shift()?.() ?? Response.json({ access_token: "t", expires_in: 3_600 }),
    );
    const sender = new FcmSender(account, at);
    const first = async (token = "a") => (await sender.send([token], payload))[0]?.error;
    expect(await first()).toMatchObject({ code: FcmClient.unsentCode });
    expect(await first()).toEqual({
      code: FcmSender.refusedKeyCode,
      message: "Google gave no access token: Invalid JWT Signature.",
    });
    expect(await first()).toBeUndefined();
    expect((await first("stale"))?.code).toBe("messaging/third-party-auth-error");
    expect(await first()).toBeUndefined();
    expect(assertions).toHaveLength(4);
  });

  test("sends nothing with a picture that is no web address, and refuses a key it cannot read", async () => {
    const { at, received } = await google();
    const { notification } = payload;
    for (const imageUrl of ["/a.png", "https://example.com/가.png", "ftp://example.com/a.png"]) {
      const [response] = await new FcmSender(account, at).send(["a"], { notification: { ...notification, imageUrl } });
      expect([response?.error?.code, received.length]).toEqual(["messaging/invalid-payload", 0]);
    }
    expect(() => new FcmSender({ ...account, private_key: "x" })).toThrow("util.error.serviceAccountKeyUnreadable");
    for (const field of ["project_id", "client_email"])
      expect(() => new FcmSender({ ...account, [field]: undefined })).toThrow("util.error.serviceAccountIncomplete");
  });
});
