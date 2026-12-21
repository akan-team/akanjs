import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { networkInterfaces } from "node:os";
import { outboundCalls, SignalSandbox, stubOutbound } from "./signalSandbox";

const outsideHost = "sandbox-check.invalid";
const ecKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({
  type: "pkcs8",
  format: "pem",
});
let server: ReturnType<typeof Bun.serve>;

const errorOf = (start: (onError: (error: Error) => void) => void) =>
  new Promise<Error>((resolve) => {
    start(resolve);
  });

beforeAll(() => {
  process.env.AKAN_TEST_LIVE = "0";
  process.env.SANDBOX_CHECK_API_KEY = "real-key-value";
  process.env.SANDBOX_CHECK_REGION = "ap-northeast-2";
  SignalSandbox.install();
  server = Bun.serve({ port: 0, fetch: () => new Response("local") });
});

afterAll(() => {
  void server.stop(true);
});

describe("SignalSandbox", () => {
  test("swaps every string under a secret-named key, at any depth, for one stand-in per value", () => {
    const env = {
      appName: "shop",
      security: { jwtSecret: "jwt-real", verifies: [["password"]] },
      mailer: { user: "ops@example.com", pass: "jwt-real" },
      github: { appId: 7, webhookSecret: "hook-real" },
      serviceAccount: { project_id: "proj", nested: { label: "kept only outside a secret" } },
      cdn: "https://cdn.example.com/assets",
      when: new Date(0),
    };

    const swapped = SignalSandbox.envOf(env);

    expect(swapped.appName).toBe("shop");
    expect(swapped.security.verifies).toEqual([["password"]]);
    expect(swapped.security.jwtSecret).not.toBe("jwt-real");
    expect(swapped.security.jwtSecret.length).toBeGreaterThanOrEqual(16);
    expect(swapped.mailer.user).toBe("ops@example.com");
    expect(swapped.mailer.pass).toBe(swapped.security.jwtSecret);
    expect(swapped.github).toMatchObject({ appId: 7 });
    expect(swapped.github.webhookSecret).not.toBe("hook-real");
    expect(swapped.serviceAccount.project_id).not.toBe("proj");
    expect(swapped.serviceAccount.nested.label).not.toBe("kept only outside a secret");
    expect(swapped.cdn).toBe("https://cdn.example.com/assets");
    expect(swapped.when).toBe(env.when);
    expect(env.security.jwtSecret).toBe("jwt-real");
  });

  test("swaps the password and secret query values of a URL, wherever it sits", () => {
    const swapped = SignalSandbox.envOf({
      database: "postgres://app:db-real@db.example.com:5432/shop",
      hook: "https://hooks.example.com/notify?token=tok-real&channel=ops",
    });

    const database = new URL(swapped.database);
    expect([database.username, database.hostname, database.pathname]).toEqual(["app", "db.example.com", "/shop"]);
    expect(database.password).not.toBe("db-real");
    const hook = new URL(swapped.hook);
    expect(hook.searchParams.get("channel")).toBe("ops");
    expect(hook.searchParams.get("token")).not.toBe("tok-real");
  });

  test("hands a private key a fresh key of the same kind, so a client parsing it at boot still can", () => {
    const escaped = ecKey.toString().replace(/\n/g, "\\n");
    const swapped = SignalSandbox.envOf({ apns: { privateKey: escaped } });

    const standIn = createPrivateKey(swapped.apns.privateKey);
    expect(standIn.asymmetricKeyType).toBe("ec");
    expect(standIn.asymmetricKeyDetails?.namedCurve).toBe("prime256v1");
    expect(swapped.apns.privateKey).not.toContain(ecKey.toString().split("\n")[1]);
  });

  test("swaps the secret-named values of the process env and leaves the rest", () => {
    expect(process.env.SANDBOX_CHECK_API_KEY).not.toBe("real-key-value");
    expect(process.env.SANDBOX_CHECK_REGION).toBe("ap-northeast-2");
  });

  test("refuses fetch to an outside host and lists it, while the test's own server answers", async () => {
    const before = outboundCalls().length;

    await expect(fetch(`https://${outsideHost}/v1/messages`)).rejects.toThrow(/sandbox refused a connection to/);
    expect(await (await fetch(`http://127.0.0.1:${server.port}/`)).text()).toBe("local");
    expect(await (await fetch(`http://localhost:${server.port}/`)).text()).toBe("local");

    expect(outboundCalls().slice(before)).toEqual([
      { host: outsideHost, url: `https://${outsideHost}/v1/messages`, via: "fetch", stubbed: false },
    ]);
  });

  test("answers a stubbed host with the stub's reply until it is removed", async () => {
    const unstub = stubOutbound(outsideHost, async (request) =>
      Response.json({ method: request.method, body: await request.text() }),
    );

    const reply = await fetch(`https://${outsideHost}/v1/messages`, { method: "POST", body: "hi" });
    expect(await reply.json()).toEqual({ method: "POST", body: "hi" });
    expect(outboundCalls().at(-1)).toMatchObject({ host: outsideHost, stubbed: true });

    unstub();
    await expect(fetch(`https://${outsideHost}/`)).rejects.toThrow(/sandbox refused/);
  });

  test("refuses node:http, node:https and node:net to an outside host as an error event", async () => {
    const httpsError = await errorOf((onError) => https.get(`https://${outsideHost}/`).on("error", onError));
    const httpError = await errorOf((onError) => http.get(`http://${outsideHost}/`).on("error", onError));
    const netError = await errorOf((onError) => net.connect({ host: outsideHost, port: 25 }).on("error", onError));

    for (const error of [httpsError, httpError, netError]) expect(error.message).toContain("sandbox refused");
    expect(
      outboundCalls()
        .slice(-3)
        .map(({ host, via }) => [host, via]),
    ).toEqual([
      [outsideHost, "socket"],
      [outsideHost, "socket"],
      [outsideHost, "socket"],
    ]);
  });

  test("lets node:http reach the test's own server", async () => {
    const body = await new Promise<string>((resolve) => {
      http.get(`http://127.0.0.1:${server.port}/`, (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve(text));
      });
    });
    expect(body).toBe("local");
  });

  test("lets fetch and node:http reach this machine through an address of its own interfaces", async () => {
    const own = Object.values(networkInterfaces())
      .flatMap((entries) => entries ?? [])
      .find((entry) => entry.family === "IPv4" && !entry.internal);
    if (!own) return;
    const before = outboundCalls().length;
    expect(await (await fetch(`http://${own.address}:${server.port}/`)).text()).toBe("local");
    const body = await new Promise<string>((resolve) => {
      http.get(`http://${own.address}:${server.port}/`, (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve(text));
      });
    });
    expect(body).toBe("local");
    expect(outboundCalls().slice(before)).toEqual([]);
  });

  test("leaves the env as it is in a live run", () => {
    process.env.AKAN_TEST_LIVE = "1";
    try {
      const env = { security: { jwtSecret: "jwt-real" } };
      expect(SignalSandbox.envOf(env)).toBe(env);
    } finally {
      process.env.AKAN_TEST_LIVE = "0";
    }
  });
});
