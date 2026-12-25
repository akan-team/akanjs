import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { accessTokenSeconds } from "@libs/util/common";
import * as utilSrvkit from "@libs/util/srvkit";
import { dayjs, getEnv } from "akanjs/base";
import { authTokenKey, Logger, sessionTokenContract } from "akanjs/common";
import type { SignalContext } from "akanjs/signal";
import type { ModulesOptions } from "../lib/option";
import { AccountMiddleware } from "./accountMiddleware";
import { Every } from "./guards";
import { RevokedSessions } from "./revokedSessions";
import { SelfSeen } from "./selfSeen";
import { SigninClient } from "./signinClient";
import { WebSession } from "./webSession";

process.env.AKAN_PUBLIC_APP_NAME ??= "shared";
process.env.AKAN_PUBLIC_REPO_NAME ??= "akanjs";
process.env.AKAN_PUBLIC_SERVE_DOMAIN ??= "localhost";

const jwtSecret = "account-middleware-test-secret";
const env = { security: { jwtSecret } } as unknown as ModulesOptions;

const accessToken = async (sid: string, expiresAt = dayjs().add(1, "hour"), id = sid) => {
  const { appName, environment } = getEnv();
  const jwt = await utilSrvkit.jwtSign({ appName, environment, tokenType: "access", sid, me: { id } }, jwtSecret, {
    expiresAt,
  });
  return `Bearer ${jwt}`;
};

const frame = async (socket: { headers: Headers; cookies: Bun.CookieMap; account?: unknown }) => {
  const context = {
    transport: "websocket",
    getWebSocketContext: () => ({ ws: { data: socket } }),
    getClientIp: () => null,
  } as unknown as SignalContext;
  await (
    await new AccountMiddleware().use(env)
  )(context, async () => undefined);
  return socket.account as { me?: { id: string } };
};

const httpCall = async (headers: Record<string, string>) => {
  const req = new Request("https://app.example.com/api/user/me", { headers }) as Request & { account?: unknown };
  const context = {
    transport: "http",
    getHttpContext: () => ({ req }),
    getClientIp: () => "203.0.113.7",
  } as unknown as SignalContext;
  await (
    await new AccountMiddleware().use(env)
  )(context, async () => undefined);
  return req.account as { me?: { id: string } };
};
const tokenOf = async (sid: string) => (await accessToken(sid)).slice("Bearer ".length);

const oauthCall = async (
  clientId: string,
  signalOption: { mcp?: boolean | "agent"; guards?: unknown[] },
  {
    origin = "http",
    key = "x",
    callEnv = env,
    sid = "s",
    type = "query",
  }: { origin?: string; key?: string; callEnv?: ModulesOptions; sid?: string; type?: string } = {},
) => {
  const { appName, environment } = getEnv();
  const jwt = await utilSrvkit.jwtSign(
    { appName, environment, tokenType: "access", sid, self: { id: "u" }, aud: "x/mcp", client_id: clientId },
    jwtSecret,
    { expiresAt: dayjs().add(1, "hour") },
  );
  const req = new Request(`https://app.example.com/api/${key}`, { headers: { authorization: `Bearer ${jwt}` } });
  const context = {
    transport: "http",
    origin,
    key,
    endpointInfo: { type, signalOption },
    getHttpContext: () => ({ req }),
    getClientIp: () => null,
  } as unknown as SignalContext;
  await (
    await new AccountMiddleware().use(callEnv)
  )(context, async () => undefined);
  return (req as Request & { account?: { self?: { id: string } } }).account;
};
const offShelfRefusal = expect.objectContaining({ statusCode: 403, message: "shared.error.agentTokenNotAllowed" });

afterEach(() => {
  RevokedSessions.use(null);
  SelfSeen.use(null);
  setSystemTime();
});

describe("AccountMiddleware", () => {
  test("verifies a socket's token once until it changes or lapses, and checks revocation on every frame", async () => {
    const resolve = spyOn(utilSrvkit, "resolveJwt");
    try {
      const socket = { headers: new Headers({ authorization: await accessToken("s1") }), cookies: new Bun.CookieMap() };
      expect((await frame(socket)).me?.id).toBe("s1");
      expect((await frame(socket)).me?.id).toBe("s1");
      expect(resolve).toHaveBeenCalledTimes(1);

      RevokedSessions.use(async (sid) => sid === "s1");
      expect((await frame(socket)).me).toBeUndefined();
      RevokedSessions.use(null);

      socket.headers.set("authorization", await accessToken("s2", dayjs().add(1, "minute")));
      expect((await frame(socket)).me?.id).toBe("s2");
      expect(resolve).toHaveBeenCalledTimes(2);
      setSystemTime(dayjs().add(2, "minute").toDate());
      expect((await frame(socket)).me).toBeUndefined();
      expect(resolve).toHaveBeenCalledTimes(3);
    } finally {
      resolve.mockRestore();
    }
  });

  test("an HTTP call takes the session cookie only when it arrives once", async () => {
    const key = authTokenKey();
    const mine = await tokenOf("mine");
    const planted = await tokenOf("planted");

    expect((await httpCall({ cookie: `${key}=${mine}` })).me?.id).toBe("mine");
    expect((await httpCall({ cookie: `${key}=${mine}; ${key}=${planted}` })).me).toBeUndefined();
    expect((await httpCall({ cookie: `${key}=${planted}; ${key}=${mine}` })).me).toBeUndefined();
    expect((await httpCall({ cookie: `jwt=${mine}` })).me).toBeUndefined();
  });

  test("a socket whose handshake sent the session cookie twice is anonymous until a frame carries a token", async () => {
    const key = authTokenKey();
    const cookie = `${key}=${await tokenOf("mine")}; ${key}=${await tokenOf("planted")}`;
    const socket: { headers: Headers; cookies: Bun.CookieMap; account?: unknown } = {
      headers: new Headers({ cookie }),
      cookies: new Bun.CookieMap(cookie),
    };
    const guarded = () =>
      new Every().canPass({ key: "guardedCall", get: () => socket.account ?? null } as unknown as SignalContext);

    expect((await frame(socket)).me).toBeUndefined();
    expect(guarded).toThrow(
      expect.objectContaining({ statusCode: 401, message: "shared.error.noAuthenticationAccount" }),
    );

    socket.headers.set("authorization", await accessToken("mine"));
    expect((await frame(socket)).me?.id).toBe("mine");
  });

  test("leaves the caller's device beside the account it resolved, signed in or not, for a sign-in to record", async () => {
    const userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
    const anonymous = await httpCall({ "user-agent": userAgent, origin: "app://localhost" });
    expect(SigninClient.of(anonymous)).toEqual({ kind: "native", userAgent, network: "203.0.113.0/24" });
    const signedIn = await httpCall({ authorization: await accessToken("device"), "user-agent": userAgent });
    expect(signedIn.me?.id).toBe("device");
    expect(SigninClient.of(signedIn)).toMatchObject({ kind: "browser", network: "203.0.113.0/24" });
  });

  test("marks a live member's own request as seen, never an agent token's, a removed member's or an admin's", async () => {
    const { appName, environment } = getEnv();
    const signed = async (claims: Record<string, unknown>) =>
      `Bearer ${await utilSrvkit.jwtSign(
        { appName, environment, tokenType: "access", sid: "seen", ...claims },
        jwtSecret,
        {
          expiresAt: dayjs().add(1, "hour"),
        },
      )}`;
    const seen: string[] = [];
    SelfSeen.use(async (userId) => {
      seen.push(userId);
    });

    await httpCall({ authorization: await signed({ self: { id: "member", roles: ["user"] } }) });
    await httpCall({ authorization: await signed({ self: { id: "gone", roles: ["user"], removedAt: dayjs() } }) });
    await httpCall({ authorization: await signed({ me: { id: "admin", roles: ["admin"] } }) });
    await httpCall({ authorization: await signed({ self: { id: "noRoles" } }) });
    await httpCall({
      authorization: await signed({ self: { id: "viaAgent", roles: ["user"] }, aud: "x/mcp", client_id: "dcr_client" }),
    });
    await httpCall({});
    await Bun.sleep(0);
    expect(seen).toEqual(["member"]);
  });

  test("an Authorization header outranks the cookies, duplicated or not", async () => {
    const key = authTokenKey();
    const cookie = `${key}=${await tokenOf("planted")}; ${key}=${await tokenOf("other")}`;

    expect((await httpCall({ cookie, authorization: await accessToken("bearer") })).me?.id).toBe("bearer");
  });

  test("a Bearer token past its expiry yields to the session cookie, and no other refused token does", async () => {
    const { appName, environment } = getEnv();
    const cookie = `${authTokenKey()}=${await tokenOf("renewed")}`;
    const lapsed = dayjs().subtract(1, "minute");
    const signedWith = async (secret: string) =>
      `Bearer ${await utilSrvkit.jwtSign({ appName, environment, tokenType: "access", sid: "x", me: { id: "x" } }, secret, { expiresAt: lapsed })}`;

    const stale = await accessToken("stale", lapsed, "renewed");

    expect((await httpCall({ cookie, authorization: stale })).me?.id).toBe("renewed");
    expect((await httpCall({ cookie, authorization: await accessToken("other", lapsed) })).me).toBeUndefined();
    expect((await httpCall({ authorization: stale })).me).toBeUndefined();
    expect((await httpCall({ cookie, authorization: await signedWith("another-secret") })).me).toBeUndefined();
    expect((await httpCall({ cookie, authorization: "Bearer not-a-token" })).me).toBeUndefined();

    RevokedSessions.use(async (sid) => sid === "signed-out");
    expect((await httpCall({ cookie, authorization: await accessToken("signed-out") })).me).toBeUndefined();
    expect((await httpCall({ cookie, authorization: await accessToken("live") })).me?.id).toBe("live");
    RevokedSessions.use(async (sid) => sid === "renewed");
    expect((await httpCall({ cookie, authorization: stale })).me).toBeUndefined();
  });

  test("a socket whose frames carry a token past its expiry is read by its handshake's session cookie", async () => {
    const cookie = `${authTokenKey()}=${await tokenOf("renewed")}`;
    const socket = {
      headers: new Headers({
        cookie,
        authorization: await accessToken("stale", dayjs().subtract(1, "minute"), "renewed"),
      }),
      cookies: new Bun.CookieMap(cookie),
    };
    expect((await frame(socket)).me?.id).toBe("renewed");
    expect((await frame(socket)).me?.id).toBe("renewed");
  });

  test("an OAuth client's token is refused off the MCP shelf, and a token an app mints for itself is not", async () => {
    await expect(oauthCall("dcr_client", { mcp: false })).rejects.toEqual(offShelfRefusal);
    await expect(oauthCall("https://client.example.com/meta.json", { mcp: false })).rejects.toEqual(offShelfRefusal);
    await expect(oauthCall("dcr_client", { mcp: "agent" })).rejects.toEqual(offShelfRefusal);
    expect((await oauthCall("dcr_client", { mcp: "agent" }, { origin: "mcp" }))?.self?.id).toBe("u");
    expect((await oauthCall("dcr_client", {}))?.self?.id).toBe("u");
    expect((await oauthCall("dcr_client", { mcp: true }))?.self?.id).toBe("u");
    expect((await oauthCall("dcr_client", { mcp: false }, { origin: "mcp" }))?.self?.id).toBe("u");
    expect((await oauthCall("dcr_client", { mcp: false, guards: [{ agents: false }] }))?.self?.id).toBe("u");
    expect((await oauthCall("app-own-runner", { mcp: false }))?.self?.id).toBe("u");
  });

  test("an endpoint an app names in offShelfEndpoints refuses an OAuth client's token like an mcp: false one", async () => {
    const excluding = { ...env, offShelfEndpoints: ["createAgentSession"] } as ModulesOptions;
    const at = (key: string, origin = "http") => ({ key, origin, callEnv: excluding });
    await expect(oauthCall("dcr_client", {}, at("createAgentSession"))).rejects.toEqual(offShelfRefusal);
    expect((await oauthCall("dcr_client", {}, at("ticketListInProject")))?.self?.id).toBe("u");
    expect((await oauthCall("dcr_client", {}, at("createAgentSession", "mcp")))?.self?.id).toBe("u");
    expect((await oauthCall("akan-runner", {}, at("createAgentSession")))?.self?.id).toBe("u");
    expect((await oauthCall("dcr_client", { guards: [{ agents: false }] }, at("createAgentSession")))?.self?.id).toBe(
      "u",
    );
    expect((await oauthCall("dcr_client", {}, { key: "createAgentSession" }))?.self?.id).toBe("u");
  });

  test("an OAuth client's token is refused at every pubsub and message, which /mcp never publishes", async () => {
    for (const type of ["pubsub", "message"]) {
      await expect(oauthCall("dcr_client", {}, { type })).rejects.toEqual(offShelfRefusal);
      await expect(oauthCall("dcr_client", { mcp: true }, { type })).rejects.toEqual(offShelfRefusal);
      expect((await oauthCall("dcr_client", { guards: [{ agents: false }] }, { type }))?.self?.id).toBe("u");
      expect((await oauthCall("app-own-runner", {}, { type }))?.self?.id).toBe("u");
      expect((await oauthCall("dcr_client", {}, { type, origin: "mcp" }))?.self?.id).toBe("u");
    }
    expect((await oauthCall("dcr_client", {}, { type: "mutation" }))?.self?.id).toBe("u");
  });

  test("a token minted on a socket frame lives one hour, whatever the handshake asked for; the same headers over HTTP keep seven days", async () => {
    const headers = sessionTokenContract.makeHeaders();
    const secondsLeft = async () => Math.round(WebSession.accessTokenExpiresAt().diff(dayjs()) / 1000);
    const minted = { onFrame: 0, overHttp: 0 };
    const use = await new AccountMiddleware().use(env);

    const socket = { url: "https://app.example.com/ws", headers: new Headers(headers), cookies: new Bun.CookieMap() };
    await use(
      { transport: "websocket", getWebSocketContext: () => ({ ws: { data: socket } }) } as unknown as SignalContext,
      async () => {
        minted.onFrame = await secondsLeft();
      },
    );
    const req = new Request("https://app.example.com/api/user/refreshJwt", { method: "POST", headers });
    await use({ transport: "http", getHttpContext: () => ({ req }) } as unknown as SignalContext, async () => {
      minted.overHttp = await secondsLeft();
    });

    expect(minted).toEqual({ onFrame: accessTokenSeconds, overHttp: WebSession.cookielessAccessTokenSeconds });
  });

  test("warns of a refusal once per grant and endpoint in ten minutes, and counts the rest in the next warning", async () => {
    const lines: { level: string | null; message: string }[] = [];
    const removeSink = Logger.addSink(
      ({ record }) => {
        if (record.name === "AccountMiddleware") lines.push({ level: record.level, message: record.message });
      },
      { minLevel: "debug" },
    );
    const refuse = async (key: string, sid = "logged") =>
      await expect(oauthCall("dcr_client", { mcp: false }, { key, sid })).rejects.toEqual(offShelfRefusal);
    const warned = () => lines.filter(({ level }) => level === "warn").map(({ message }) => message);
    try {
      await refuse("appearanceOfSelf");
      await refuse("appearanceOfSelf");
      await refuse("appearanceOfSelf");
      await refuse("devModeOfSelf");
      await refuse("appearanceOfSelf", "another grant");
      expect(warned()).toEqual([
        "OAuth token of client dcr_client refused at appearanceOfSelf",
        "OAuth token of client dcr_client refused at devModeOfSelf",
        "OAuth token of client dcr_client refused at appearanceOfSelf",
      ]);
      expect(lines.filter(({ level }) => level === "debug")).toHaveLength(2);

      setSystemTime(dayjs().add(11, "minute").toDate());
      await refuse("appearanceOfSelf");
      expect(warned().at(-1)).toBe(
        "OAuth token of client dcr_client refused at appearanceOfSelf, 2 more since the last warning",
      );
    } finally {
      removeSink();
    }
  });

  test("a revocation check that fails drops an admin identity and keeps a user's", async () => {
    const { appName, environment } = getEnv();
    const signed = async (claims: Record<string, unknown>) =>
      `Bearer ${await utilSrvkit.jwtSign({ appName, environment, tokenType: "access", ...claims }, jwtSecret, {
        expiresAt: dayjs().add(1, "hour"),
      })}`;
    RevokedSessions.use(async () => {
      throw new Error("cache unreachable");
    });
    try {
      const both = (await httpCall({
        authorization: await signed({ self: { id: "u" }, selfSid: "s1", me: { id: "a" }, meSid: "s2" }),
      })) as { self?: { id: string }; me?: { id: string } };
      expect(both.self?.id).toBe("u");
      expect(both.me).toBeUndefined();
      expect((await httpCall({ authorization: await accessToken("legacy-admin") })).me).toBeUndefined();
      const user = (await httpCall({ authorization: await signed({ sid: "s3", self: { id: "u" } }) })) as {
        self?: { id: string };
      };
      expect(user.self?.id).toBe("u");
    } finally {
      RevokedSessions.use(null);
    }
  });

  test("a session's account carries a live first-party token only, never an agent's", async () => {
    const { appName, environment } = getEnv();
    const sign = async (claims: Record<string, unknown>, expiresAt = dayjs().add(1, "hour")) =>
      await utilSrvkit.jwtSign({ appName, environment, tokenType: "access", ...claims }, jwtSecret, { expiresAt });
    const live = await AccountMiddleware.sessionAccountOf(jwtSecret, await sign({ sid: "s", self: { id: "u" } }));
    expect((live as { self?: { id: string } } | undefined)?.self?.id).toBe("u");
    const agent = await sign({ sid: "s", self: { id: "u" }, aud: "x/mcp", client_id: "dcr_client" });
    expect(await AccountMiddleware.sessionAccountOf(jwtSecret, agent)).toBeUndefined();
    const lapsed = await sign({ sid: "s", self: { id: "u" } }, dayjs().subtract(1, "minute"));
    expect(await AccountMiddleware.sessionAccountOf(jwtSecret, lapsed)).toBeUndefined();
    expect(await AccountMiddleware.sessionAccountOf(jwtSecret, await sign({ tokenType: "refresh" }))).toBeUndefined();
    expect(await AccountMiddleware.sessionAccountOf(jwtSecret, undefined)).toBeUndefined();
    RevokedSessions.use(async (sessionId) => sessionId === "gone");
    const revoked = await AccountMiddleware.sessionAccountOf(jwtSecret, await sign({ sid: "gone", self: { id: "u" } }));
    expect(revoked).toBeUndefined();
  });
});
