import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { createServer as createHttp2Server, type ServerHttp2Stream } from "node:http2";

import { ApnsClient } from "./apnsClient";
import { DiscordApi } from "./discordApi";
import { FcmClient, type FcmSender } from "./fcmClient";
import { GithubApp } from "./githubApp";
import { PurpleApi } from "./purpleApi";
import { ObjectStorageApi } from "./storageApi";

process.env.AKAN_PUBLIC_APP_NAME ??= "util";
process.env.AKAN_PUBLIC_REPO_NAME ??= "akanjs";
process.env.AKAN_PUBLIC_SERVE_DOMAIN ??= "localhost";

interface Sample {
  labels: { service: string; outcome: string };
  value: number;
}
const { __akanMetricRegistry: registry } = process as unknown as {
  __akanMetricRegistry: { snapshot: () => { name: string; samples: Sample[] }[] };
};

const countsOf = (service: string) => {
  const samples = registry.snapshot().find(({ name }) => name === "akan_outside_calls_total")?.samples ?? [];
  return new Map(
    samples.filter(({ labels }) => labels.service === service).map(({ labels, value }) => [labels.outcome, value]),
  );
};
const outcomesOf = async (service: string, run: () => Promise<unknown>) => {
  const before = countsOf(service);
  await run().catch(() => undefined);
  return Object.fromEntries(
    [...countsOf(service)].flatMap(([outcome, value]) => {
      const added = value - (before.get(outcome) ?? 0);
      return added ? [[outcome, added]] : [];
    }),
  );
};

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const silent = () => new Promise<Response>(() => undefined);

describe("what the metrics say of a call to an outside service", () => {
  let answer: (req: Request) => Response | Promise<Response> = silent;
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch: (req) => answer(req) });
  const url = `http://127.0.0.1:${server.port}`;
  const spies: { mockRestore: () => void }[] = [];

  beforeEach(() => {
    const realFetch = globalThis.fetch;
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    const realSetTimeout = globalThis.setTimeout;
    spies.push(
      spyOn(globalThis, "fetch").mockImplementation(
        (async (_address: unknown, init?: RequestInit) => await realFetch(url, init)) as typeof fetch,
      ),
      spyOn(AbortSignal, "timeout").mockImplementation(() => realTimeout(100)),
      spyOn(globalThis, "setTimeout").mockImplementation(((task: () => void, ms = 0) =>
        realSetTimeout(task, Math.min(ms, 100))) as typeof setTimeout),
    );
  });
  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });
  afterAll(() => {
    server.stop(true);
  });
  const quiet = <Api extends { logger: { error: unknown } }>(api: Api) => {
    for (const level of ["debug", "info", "warn", "error"] as const)
      spies.push(spyOn(api.logger as Record<typeof level, () => void>, level).mockImplementation(() => undefined));
    return api;
  };

  test("a text message", async () => {
    const options = { phone: "0212345678", apiKey: "standin", apiSecret: "standin" };
    const send = async () => await quiet(Object.assign(new PurpleApi(), { options })).send("01012345678", "hello");
    answer = () => Response.json({ failedMessageList: [] });
    expect(await outcomesOf("sms", send)).toEqual({ ok: 1 });
    answer = () => Response.json({ failedMessageList: [{ statusCode: "3040" }] });
    expect(await outcomesOf("sms", send)).toEqual({ failed: 1 });
    answer = silent;
    expect(await outcomesOf("sms", send)).toEqual({ timeout: 1 });
  });

  test("a Discord message, once with every wait it asks for", async () => {
    const options = { webhook: "https://discord.com/api/webhooks/1/token" };
    const post = async () => await quiet(Object.assign(new DiscordApi(), { options })).log("hello");
    const waits = [0.25];
    answer = () => {
      const retry_after = waits.shift();
      return retry_after ? Response.json({ retry_after }, { status: 429 }) : new Response(null, { status: 204 });
    };
    expect(await outcomesOf("discord", post)).toEqual({ ok: 1 });
    answer = () => new Response(null, { status: 400 });
    expect(await outcomesOf("discord", post)).toEqual({ failed: 1 });
    answer = silent;
    expect(await outcomesOf("discord", post)).toEqual({ timeout: 1 });
  });

  test("a call to GitHub, where a repository it does not know is an answer", async () => {
    const read = async () =>
      await new GithubApp().getRepository({ owner: "akan-team", repo: "akanjs", accessToken: "standin" });
    for (const [status, outcome] of [
      [200, "ok"],
      [404, "ok"],
      [502, "failed"],
    ] as const) {
      answer = () => Response.json({ id: 1, name: "akanjs", full_name: "akan-team/akanjs" }, { status });
      expect([status, await outcomesOf("github", read)]).toEqual([status, { [outcome]: 1 }]);
    }
    answer = silent;
    expect(await outcomesOf("github", read)).toEqual({ timeout: 1 });

    const options = { id: 1, clientId: "standin", clientSecret: "standin" };
    const exchange = async () => await Object.assign(new GithubApp(), { options }).getAccessToken("used");
    answer = () => Response.json({ error: "bad_verification_code" });
    expect(await outcomesOf("github", exchange)).toEqual({ failed: 1 });
    answer = () => Response.json({ access_token: "standin", token_type: "bearer", scope: "" });
    expect(await outcomesOf("github", exchange)).toEqual({ ok: 1 });
  });

  test("a push over FCM, where a phone that is gone is an answer", async () => {
    const error = (code: string) => ({ success: false, error: { code, message: code } });
    const gone = error("messaging/registration-token-not-registered");
    const push = async (responses: unknown[] | Error) => {
      const sender = {
        sendEachForMulticast: async () => (Array.isArray(responses) ? { responses } : await Promise.reject(responses)),
      } as unknown as FcmSender;
      return await outcomesOf(
        "fcm",
        async () => await new FcmClient({ retryDelaysMs: [] }).send(sender, ["a", "b"], { notification: {} }),
      );
    };
    expect(await push([{ success: true }, error("messaging/internal-error")])).toEqual({ ok: 1 });
    expect(await push([gone, gone])).toEqual({ ok: 1 });
    expect(await push([error("messaging/internal-error"), error("app/network-error")])).toEqual({ failed: 1 });
    expect(await push([error("app/network-timeout"), error("app/network-timeout")])).toEqual({ timeout: 1 });
    expect(await push(Object.assign(new Error("slow"), { code: "app/network-timeout" }))).toEqual({ timeout: 1 });
    expect(await push(new Error("GOAWAY"))).toEqual({ failed: 1 });
  });

  test("a push over APNs, where a phone that is gone is an answer", async () => {
    const apns = createHttp2Server();
    apns.on("stream", (stream: ServerHttp2Stream, headers) => {
      const status = Number(String(headers[":path"]).split("/").at(-1));
      if (!status) return;
      stream.respond({ ":status": status });
      stream.end(status === 200 ? "" : JSON.stringify({ reason: status === 410 ? "Unregistered" : "TopicDisallowed" }));
    });
    await new Promise<void>((resolve) => apns.listen(0, "127.0.0.1", resolve));
    const host = `http://127.0.0.1:${(apns.address() as { port: number }).port}`;
    const key = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const client = new ApnsClient(
      { teamId: "T", keyId: "K", privateKey: key, bundleId: "com.example.app", environment: "production" },
      { hosts: { production: host, sandbox: host }, requestTimeoutMs: 100, retryDelaysMs: [] },
    );
    const push = async (token: string) =>
      await outcomesOf("apns", async () => await client.send(token, { title: "t", body: "b" }));
    expect(await push("200")).toEqual({ ok: 1 });
    expect(await push("410")).toEqual({ ok: 1 });
    expect(await push("400")).toEqual({ failed: 1 });
    expect(await push("0")).toEqual({ timeout: 1 });
    client.close();
    apns.close();
  });

  describe("the file storage", () => {
    const storageOf = () =>
      quiet(
        new ObjectStorageApi("shop", {
          service: "custom",
          region: "ap-northeast-2",
          accessKey: "standin",
          secretAccessKey: "standin",
          distributionId: null,
          bucket: "bucket",
          host: "cdn.example.com",
          endpoint: url,
        }),
      );
    const refusal = (code: string, status: number) =>
      new Response(`<?xml version="1.0"?><Error><Code>${code}</Code></Error>`, { status });

    test("counts a download once, however many parts it comes in", async () => {
      const storage = storageOf();
      const read = async () => await new Response(await storage.readReadyData("a.bin")).bytes();
      answer = () => new Response(new Blob([new Uint8Array(4 * 1024 * 1024)]).stream());
      expect(await outcomesOf("storage", read)).toEqual({ ok: 1 });
      answer = silent;
      expect(await outcomesOf("storage", read)).toEqual({ timeout: 1 });
    });

    test("takes a file that is not there for an answer", async () => {
      const storage = storageOf();
      const calls = {
        read: async () => await storage.readReadyData("a.bin"),
        type: async () => await storage.getDataType("a.bin"),
        open: async () => await storage.makePublic("a.bin"),
      };
      for (const [name, call] of Object.entries(calls)) {
        answer = () => refusal("NoSuchKey", 404);
        expect([name, await outcomesOf("storage", call)]).toEqual([name, { ok: 1 }]);
        answer = () => refusal("AccessDenied", 403);
        expect([name, await outcomesOf("storage", call)]).toEqual([name, { failed: 1 }]);
      }
    });

    test("does not take the blame for an upload whose sender went away", async () => {
      const storage = storageOf();
      const upload = async (body: ReadableStream<Uint8Array>) =>
        await outcomesOf("storage", async () => await storage.uploadDataFromReadableStream({ path: "a.bin", body }));
      const bytes = () => new Blob([new Uint8Array(1024)]).stream();
      answer = () => new Response(null, { headers: { etag: '"standin"' } });
      expect(await upload(bytes())).toEqual({ ok: 1 });
      const gone = new ReadableStream<Uint8Array>({ pull: () => Promise.reject(new Error("the sender went away")) });
      expect(await upload(gone)).toEqual({ cancelled: 1 });
      answer = () => refusal("AccessDenied", 403);
      expect(await upload(bytes())).toEqual({ failed: 1 });
      answer = silent;
      expect(await upload(bytes())).toEqual({ timeout: 1 });
    });
  });
});
