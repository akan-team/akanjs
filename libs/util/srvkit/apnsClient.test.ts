import { afterEach, describe, expect, test } from "bun:test";
import { generateKeyPairSync, verify } from "node:crypto";
import {
  constants,
  createServer,
  type Http2Server,
  type IncomingHttpHeaders,
  type ServerHttp2Stream,
} from "node:http2";
import { connect as dial, createServer as createTcpServer, type Server, type Socket } from "node:net";

import { ApnsClient } from "./apnsClient";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const credentials = {
  teamId: "TEAM123456",
  keyId: "KEY1234567",
  privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  bundleId: "com.example.app",
};
const message = { title: "New reply", body: "Mina answered", url: "/en/chat/1", tag: "chat-1", badge: 3 };

interface Received {
  headers: IncomingHttpHeaders;
  body: Record<string, unknown>;
}

const servers: (Http2Server | Server)[] = [];

//? An APNs stand-in over cleartext HTTP/2: `answer` picks each response from the device token in the path.
const apnsStandIn = async (answer: (token: string) => { status: number; reason?: string } | null) => {
  const received: Received[] = [];
  const server = createServer();
  server.on("stream", (stream: ServerHttp2Stream, headers: IncomingHttpHeaders) => {
    let text = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
      text += chunk;
    });
    stream.on("end", () => {
      received.push({ headers, body: JSON.parse(text) as Record<string, unknown> });
      const answered = answer(String(headers[":path"]).split("/").at(-1) ?? "");
      if (!answered) return;
      const { status, reason } = answered;
      stream.respond({ ":status": status });
      stream.end(reason ? JSON.stringify({ reason }) : "");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  servers.push(server);
  return { url: `http://localhost:${(server.address() as { port: number }).port}`, received };
};

//? A NAT that forgets a connection: `silence()` stops passing bytes on the open ones and closes none of them.
const forgetfulNat = async (target: string) => {
  const links: { isSilent: boolean }[] = [];
  const nat = createTcpServer((near: Socket) => {
    const link = { isSilent: false };
    links.push(link);
    const far = dial(Number(new URL(target).port), "localhost");
    near.on("data", (chunk) => void (link.isSilent || far.write(chunk)));
    far.on("data", (chunk) => void (link.isSilent || near.write(chunk)));
    near.on("close", () => far.destroy()).on("error", () => far.destroy());
    far.on("error", () => near.destroy());
  });
  await new Promise<void>((resolve) => nat.listen(0, resolve));
  servers.push(nat);
  return {
    url: `http://localhost:${(nat.address() as { port: number }).port}`,
    links,
    silence: () => {
      for (const link of links) link.isSilent = true;
    },
  };
};

afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

describe("ApnsClient", () => {
  test("signs an ES256 provider token Apple can verify with the key's public half, and reuses it", () => {
    const client = new ApnsClient(credentials);
    const token = client.providerToken(1_000_000);
    const [header = "", claims = "", signature = ""] = token.split(".");

    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY1234567" });
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({ iss: "TEAM123456", iat: 1000 });
    const signed = Buffer.from(`${header}.${claims}`);
    const raw = Buffer.from(signature, "base64url");
    expect(verify("sha256", signed, { key: publicKey, dsaEncoding: "ieee-p1363" }, raw)).toBe(true);
    expect(client.providerToken(1_000_000 + 49 * 60 * 1000)).toBe(token);
    expect(client.providerToken(1_000_000 + 51 * 60 * 1000)).not.toBe(token);
  });

  test("puts the deep link beside aps, where the app reads a push's data", () => {
    expect(ApnsClient.payloadOf(message)).toEqual({
      aps: {
        alert: { title: "New reply", body: "Mina answered" },
        sound: "default",
        "mutable-content": 1,
        badge: 3,
        "thread-id": "chat-1",
      },
      url: "/en/chat/1",
    });
  });

  test("includes subtitle, conversationTitle, and sender profile for communication notifications", () => {
    expect(
      ApnsClient.payloadOf({
        title: "마케팅",
        subtitle: "ann",
        body: "@도우미",
        url: "/channel/c1",
        tag: "channel:c1",
        conversationTitle: "마케팅",
        sender: {
          id: "user:u1",
          name: "ann",
          avatarUrl: "https://koyo.example/notice-avatar/initial/62.png?t=1",
          kind: "user",
        },
      }),
    ).toEqual({
      aps: {
        alert: { title: "마케팅", subtitle: "ann", body: "@도우미" },
        sound: "default",
        "mutable-content": 1,
        "thread-id": "channel:c1",
      },
      url: "/channel/c1",
      conversationTitle: "마케팅",
      sender: {
        id: "user:u1",
        name: "ann",
        avatarUrl: "https://koyo.example/notice-avatar/initial/62.png?t=1",
        kind: "user",
      },
    });
  });

  test("names the sender under the title, unless the message has a second line of its own", () => {
    const sender = { name: "Mina", avatarUrl: "https://example.com/mina.png" };
    const named = ApnsClient.payloadOf({
      title: "Design",
      body: "Looks good",
      imageUrl: "https://example.com/a.png",
      sender,
    });
    expect(named.aps.alert).toEqual({ title: "Design", subtitle: "Mina", body: "Looks good" });
    expect(named).toMatchObject({ sender, imageUrl: "https://example.com/a.png" });
    const lined = ApnsClient.payloadOf({ title: "Design", subtitle: "Review", body: "Looks good", sender });
    expect(lined.aps.alert.subtitle).toBe("Review");
  });

  test("sends an alert with the topic, the bearer token and the collapse id", async () => {
    const production = await apnsStandIn(() => ({ status: 200 }));
    const client = new ApnsClient(credentials, { hosts: { production: production.url, sandbox: production.url } });

    expect(await client.send("a1b2", message)).toEqual({ ok: true });
    const [{ headers, body }] = production.received as [Received];
    expect(headers[":path"]).toBe("/3/device/a1b2");
    expect(headers["apns-topic"]).toBe("com.example.app");
    expect(headers["apns-push-type"]).toBe("alert");
    expect(headers["apns-collapse-id"]).toBe("chat-1");
    expect(headers.authorization).toBe(`bearer ${client.providerToken()}`);
    expect(body.url).toBe("/en/chat/1");
    expect(headers["apns-expiration"]).toBeUndefined();
    await client.send("a1b2", { ...message, expireAt: new Date(1_800_000_000_500) });
    expect(production.received[1]?.headers["apns-expiration"]).toBe("1800000000");
    client.close();
  });

  test("folds a tag no header can carry into a collapse id of its own, and leaves the thread its name", async () => {
    const production = await apnsStandIn(() => ({ status: 200 }));
    const client = new ApnsClient(credentials, { hosts: { production: production.url, sandbox: production.url } });
    const tags = [
      "방".repeat(30),
      "방".repeat(30),
      `${"r".repeat(64)}-1`,
      `${"r".repeat(64)}-2`,
      "r".repeat(64),
      "a b\nc",
    ];
    for (const tag of tags) expect(await client.send("a1b2", { ...message, tag })).toEqual({ ok: true });

    const ids = production.received.map(({ headers }) => String(headers["apns-collapse-id"]));
    for (const id of ids) expect(id).toMatch(/^[\x21-\x7e]{1,64}$/);
    expect(ids[1]).toBe(ids[0] as string);
    expect(new Set(ids).size).toBe(5);
    expect(ids[4]).toBe("r".repeat(64));
    const threads = production.received.map(({ body }) => (body.aps as Record<string, unknown>)["thread-id"]);
    expect(threads).toEqual(tags);
    client.close();
  });

  test("sends the icon's number alone with no alert, sound or collapse id, at the low priority", async () => {
    const production = await apnsStandIn(() => ({ status: 200 }));
    const client = new ApnsClient(credentials, { hosts: { production: production.url, sandbox: production.url } });

    expect(await client.sendBadge("a1b2", 0)).toEqual({ ok: true });
    const [{ headers, body }] = production.received as [Received];
    expect(body).toEqual({ aps: { badge: 0 } });
    expect(headers["apns-push-type"]).toBe("alert");
    expect(headers["apns-priority"]).toBe("5");
    expect(headers["apns-collapse-id"]).toBeUndefined();
    client.close();
  });

  test("sends a silent push as a background one at the low priority, its data beside an aps with nothing to show", async () => {
    const production = await apnsStandIn(() => ({ status: 200 }));
    const client = new ApnsClient(credentials, { hosts: { production: production.url, sandbox: production.url } });

    const push = { data: { kind: "sync" }, tag: "sync", expireAt: new Date(1_800_000_000_500) };
    expect(await client.sendSilent("a1b2", push)).toEqual({ ok: true });
    const [{ headers, body }] = production.received as [Received];
    expect(body).toEqual({ aps: { "content-available": 1 }, kind: "sync" });
    expect(headers["apns-push-type"]).toBe("background");
    expect(headers["apns-priority"]).toBe("5");
    expect(headers["apns-topic"]).toBe("com.example.app");
    expect(headers["apns-collapse-id"]).toBe("sync");
    expect(headers["apns-expiration"]).toBe("1800000000");
    client.close();
  });

  test("sends a Live Activity push to the liveactivity topic, its data as the extension's content state", async () => {
    const production = await apnsStandIn(() => ({ status: 200 }));
    const client = new ApnsClient(credentials, { hosts: { production: production.url, sandbox: production.url } });

    const started = {
      event: "start",
      kind: "delivery",
      data: { title: "Order #42", eta: 1_700_000_300_000 },
      alert: { title: "On the way", body: "Order #42 left the store" },
      staleDate: 1_700_000_900_000,
    } as const;
    expect(await client.sendLiveActivity("start-token", started)).toEqual({ ok: true });
    expect(
      await client.sendLiveActivity("activity-token", {
        event: "end",
        data: {},
        dismissAt: 1_700_000_600_000,
        priority: 5,
      }),
    ).toEqual({ ok: true });
    const [start, end] = production.received as [Received, Received];
    expect(start.headers["apns-topic"]).toBe("com.example.app.push-type.liveactivity");
    expect(start.headers["apns-push-type"]).toBe("liveactivity");
    expect(start.headers["apns-priority"]).toBe("10");
    expect(end.headers["apns-priority"]).toBe("5");
    expect(ApnsClient.liveActivityPayloadOf(started, 1_700_000_000_000)).toEqual({
      aps: {
        timestamp: 1_700_000_000,
        event: "start",
        "content-state": { data: '{"title":"Order #42","eta":1700000300000}' },
        "stale-date": 1_700_000_900,
        alert: { title: "On the way", body: "Order #42 left the store", sound: "default" },
        "attributes-type": "AkanActivityAttributes",
        attributes: { kind: "delivery" },
        "input-push-token": 1,
      },
    });
    expect((end.body.aps as Record<string, unknown>)["dismissal-date"]).toBe(1_700_000_600);
    expect(await client.sendLiveActivity("activity-token", { event: "update", data: { x: "y".repeat(4096) } })).toEqual(
      {
        ok: false,
        status: 413,
        reason: "PayloadTooLarge",
      },
    );
    expect(production.received).toHaveLength(2);
    client.close();
  });

  test("tries the sandbox for a token production calls bad, which is what a development build registers", async () => {
    const production = await apnsStandIn(() => ({ status: 400, reason: "BadDeviceToken" }));
    const sandbox = await apnsStandIn(() => ({ status: 200 }));
    const client = new ApnsClient(credentials, { hosts: { production: production.url, sandbox: sandbox.url } });

    expect(await client.send("dev-token", message)).toEqual({ ok: true });
    expect([production.received.length, sandbox.received.length]).toEqual([1, 1]);
    client.close();
  });

  test("stays on the environment it is told to, and reports a token that is gone", async () => {
    const production = await apnsStandIn(() => ({ status: 410, reason: "Unregistered" }));
    const sandbox = await apnsStandIn(() => ({ status: 200 }));
    const client = new ApnsClient(
      { ...credentials, environment: "production" },
      { hosts: { production: production.url, sandbox: sandbox.url } },
    );

    const result = await client.send("uninstalled", message);
    expect(result).toEqual({ ok: false, status: 410, reason: "Unregistered" });
    expect(sandbox.received).toHaveLength(0);
    expect(ApnsClient.isGone({ status: 410, reason: "Unregistered" })).toBe(true);
    expect(ApnsClient.isGone({ status: 400, reason: "BadDeviceToken" })).toBe(true);
    expect(ApnsClient.isGone({ status: 403, reason: "InvalidProviderToken" })).toBe(false);
    client.close();
  });

  test("calls a token gone that both environments call bad, and keeps it where only one was asked", () => {
    const [bad, unregistered] = [
      { status: 400, reason: "BadDeviceToken" },
      { status: 410, reason: "Unregistered" },
    ];
    expect([undefined, "production", "sandbox"].map((asked) => ApnsClient.isGone(bad, asked as "sandbox"))).toEqual([
      true,
      false,
      false,
    ]);
    expect(ApnsClient.isGone(unregistered, "sandbox")).toBe(true);
  });

  test("answers a key it cannot sign with as a failed send, for every kind of push", async () => {
    const production = await apnsStandIn(() => ({ status: 200 }));
    const client = new ApnsClient(
      { ...credentials, privateKey: "not a key", environment: "production" },
      { hosts: { production: production.url, sandbox: production.url } },
    );

    for (const sending of [client.send("a1b2", message), client.sendLiveActivity("a1b2", { event: "end", data: {} })])
      expect(await sending).toMatchObject({ ok: false, status: 0, reason: expect.any(String) });
    expect(production.received).toHaveLength(0);
    client.close();
  });

  test("replaces an idle connection that no longer answers before it sends, for every push waiting on it", async () => {
    const production = await apnsStandIn(() => ({ status: 200 }));
    const nat = await forgetfulNat(production.url);
    const client = new ApnsClient(credentials, {
      hosts: { production: nat.url, sandbox: nat.url },
      idleMs: 0,
      pingTimeoutMs: 100,
      requestTimeoutMs: 1000,
    });
    expect(await client.send("a1b2", message)).toEqual({ ok: true });
    expect(await client.send("a1b2", message)).toEqual({ ok: true });
    expect(nat.links).toHaveLength(1);

    nat.silence();
    expect(await Promise.all([client.send("a1b2", message), client.send("c3d4", message)])).toEqual([
      { ok: true },
      { ok: true },
    ]);
    expect(nat.links).toHaveLength(2);
    expect(production.received).toHaveLength(4);
    client.close();
  });

  test("leaves a connection a push timed out on, so the next push arrives", async () => {
    const production = await apnsStandIn(() => ({ status: 200 }));
    const nat = await forgetfulNat(production.url);
    const client = new ApnsClient(credentials, {
      hosts: { production: nat.url, sandbox: nat.url },
      requestTimeoutMs: 100,
    });
    expect(await client.send("a1b2", message)).toEqual({ ok: true });

    nat.silence();
    expect(await client.send("a1b2", message)).toEqual({ ok: false, status: 0, reason: "Timeout" });
    expect(await client.send("a1b2", message)).toEqual({ ok: true });
    client.close();
  });

  test("sends a push again when APNs refused the stream unprocessed, and only then", async () => {
    const codes = [constants.NGHTTP2_REFUSED_STREAM, constants.NGHTTP2_INTERNAL_ERROR];
    let streamNum = 0;
    const server = createServer();
    server.on("stream", (stream: ServerHttp2Stream) => {
      const code = codes[streamNum++];
      stream.on("error", () => undefined);
      if (code !== undefined) return stream.close(code);
      stream.respond({ ":status": 200 });
      stream.end();
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    servers.push(server);
    const url = `http://localhost:${(server.address() as { port: number }).port}`;
    const client = new ApnsClient(credentials, { hosts: { production: url, sandbox: url } });

    expect(await client.send("a1b2", message)).toMatchObject({ ok: false, status: 0 });
    expect(streamNum).toBe(2);
    expect(await client.send("a1b2", message)).toEqual({ ok: true });
    expect(streamNum).toBe(3);
    client.close();
  });

  test("sends a push again that APNs was too busy to take, and not one it refused for good", async () => {
    const busyList = [
      { status: 503, reason: "ServiceUnavailable" },
      { status: 429, reason: "TooManyRequests" },
    ];
    const production = await apnsStandIn((token) =>
      token === "gone" ? { status: 410, reason: "Unregistered" } : (busyList.shift() ?? { status: 200 }),
    );
    const client = new ApnsClient(credentials, {
      hosts: { production: production.url, sandbox: production.url },
      retryDelaysMs: [5, 5, 5],
    });

    expect(await client.send("a1b2", message)).toEqual({ ok: true });
    expect(production.received).toHaveLength(3);
    expect(await client.send("gone", message)).toMatchObject({ ok: false, status: 410 });
    expect(production.received).toHaveLength(4);
    client.close();
  });

  test("sends a push again that never got a connection, once there is one", async () => {
    const production = await apnsStandIn(() => ({ status: 200 }));
    const port = Number(new URL(production.url).port);
    const server = servers.pop();
    await new Promise((resolve) => server?.close(resolve));
    const client = new ApnsClient(credentials, {
      hosts: { production: production.url, sandbox: production.url },
      retryDelaysMs: [50, 500, 500],
    });
    const sending = client.send("a1b2", message);
    await Bun.sleep(100);
    await new Promise<void>((resolve) => server?.listen(port, resolve));
    if (server) servers.push(server);
    expect(await sending).toEqual({ ok: true });
    expect(production.received).toHaveLength(1);
    client.close();
  });

  test("leaves a push that waits to go again where a newer one took its place on the phone", async () => {
    const answerList = [{ status: 503, reason: "ServiceUnavailable" }];
    const production = await apnsStandIn(() => answerList.shift() ?? { status: 200 });
    const client = new ApnsClient(credentials, {
      hosts: { production: production.url, sandbox: production.url },
      retryDelaysMs: [100],
    });
    const older = client.send("a1b2", { ...message, body: "older" });
    await Bun.sleep(30);
    expect(await client.send("a1b2", { ...message, body: "newer" })).toEqual({ ok: true });
    expect(await older).toMatchObject({ ok: false, status: 503 });
    const bodyList = production.received.map(({ body }) => (body.aps as { alert: { body: string } }).alert.body);
    expect(bodyList).toEqual(["older", "newer"]);
    client.close();
  });

  describe("a provider token APNs refuses", () => {
    const realNow = Date.now;
    afterEach(() => {
      Date.now = realNow;
    });
    //? Apple's rule: a token made over an hour ago is expired, and one from an hour ahead is not valid.
    const apnsWithClock = async () => {
      const issuedAts: number[] = [];
      const server = createServer();
      server.on("stream", (stream: ServerHttp2Stream, headers: IncomingHttpHeaders) => {
        const claims = String(headers.authorization).split(".")[1] ?? "";
        const { iat } = JSON.parse(Buffer.from(claims, "base64url").toString()) as { iat: number };
        issuedAts.push(iat);
        const age = realNow() / 1000 - iat;
        const reason = age > 3_600 ? "ExpiredProviderToken" : age < -60 ? "InvalidProviderToken" : null;
        stream.respond({ ":status": reason ? 403 : 200 });
        stream.end(reason ? JSON.stringify({ reason }) : "");
      });
      await new Promise<void>((resolve) => server.listen(0, resolve));
      servers.push(server);
      const url = `http://localhost:${(server.address() as { port: number }).port}`;
      return { issuedAts, client: new ApnsClient(credentials, { hosts: { production: url, sandbox: url } }) };
    };
    const hourMs = 3_600_000;

    test("is made anew once the server's clock was put right, whichever way it was wrong", async () => {
      for (const [skewMs, reason] of [
        [hourMs, "InvalidProviderToken"],
        [-2 * hourMs, "ExpiredProviderToken"],
      ] as const) {
        const { client, issuedAts } = await apnsWithClock();
        Date.now = () => realNow() + skewMs;
        expect(await client.send("a1b2", message)).toEqual({ ok: false, status: 403, reason });
        expect(issuedAts).toHaveLength(1);

        Date.now = realNow;
        const phones = ["a1b2", "c3d4", "e5f6"];
        const answers = await Promise.all(phones.map(async (phone) => await client.send(phone, message)));
        expect(answers).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
        expect(new Set(issuedAts).size).toBe(2);
        client.close();
      }
    });

    test("is kept while it is young, since APNs refuses a server that renews it more often than every 20 minutes", async () => {
      const production = await apnsStandIn(() => ({ status: 403, reason: "InvalidProviderToken" }));
      const client = new ApnsClient(credentials, { hosts: { production: production.url, sandbox: production.url } });
      for (let sendNum = 0; sendNum < 3; sendNum++)
        expect(await client.send("a1b2", message)).toMatchObject({ ok: false, status: 403 });
      expect(new Set(production.received.map(({ headers }) => headers.authorization)).size).toBe(1);
      expect(production.received).toHaveLength(3);
      client.close();
    });
  });

  test("lets a phone that never answers hold up nobody else's push", async () => {
    const production = await apnsStandIn((token) => (token === "slow" ? null : { status: 200 }));
    const client = new ApnsClient(credentials, {
      hosts: { production: production.url, sandbox: production.url },
      requestTimeoutMs: 1_500,
    });
    const startedAt = Date.now();
    const slow = client.send("slow", message);
    const others = Array.from({ length: 300 }, async (_, idx) => await client.send(`phone${idx}`, message));
    expect((await Promise.all(others)).every(({ ok }) => ok)).toBe(true);
    expect(Date.now() - startedAt).toBeLessThan(1_000);
    expect(await slow).toMatchObject({ ok: false, reason: "Timeout" });
    client.close();
  });
});
