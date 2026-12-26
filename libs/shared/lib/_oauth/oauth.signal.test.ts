import { afterAll, beforeAll, beforeEach, describe, expect, it, setSystemTime, spyOn } from "bun:test";
import * as adminSpec from "@libs/shared/lib/admin/admin.signal.spec";
import * as userSpec from "@libs/shared/lib/user/user.signal.spec";
import { RevokedSessions, type SerAccount } from "@libs/shared/srvkit";
import { createOpaqueToken } from "@libs/util/srvkit";
import { dayjs, getApiPrefix } from "akanjs/base";
import { OAuthClientIdMetadata, OAuthPkce } from "akanjs/server";
import { getLiveService, getOrSetupSignalTestFetch } from "akanjs/test";

import type * as srv from "../srv";
import type { fetch as sharedFetch } from "../useServer";
import { OauthService } from "./oauth.service";

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  error?: string;
  error_description?: string;
}
interface Claims {
  aud: string;
  iss: string;
  client_id: string;
  sub: string;
  sid: string;
  tokenType: string;
  self: { id: string };
  scope?: string;
}
interface ToolResult {
  result: { isError: boolean; content: { text: string }[]; tools: { name: string }[] };
}
type Json = Record<string, string> & { error?: string; error_description?: string };
interface Connection {
  sessionId: string;
  clientId: string;
  clientName: string;
  userAgent: string;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

const decode = (jwt: string): Claims =>
  JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString()) as Claims;
const json = async <T = Json>(res: Response) => (await res.json()) as T;
const redirectUri = "http://localhost:51234/callback";
const verifier = createOpaqueToken(32);
const challenge = OAuthPkce.challengeOf(verifier);
const initialize = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "probe", version: "0" } },
};

describe("Oauth Signal", () => {
  let anonFetch: typeof sharedFetch;
  let owner: userSpec.UserAgent, other: userSpec.UserAgent;
  let base = "";
  let resource = "";
  let clientId = "";
  let code = "";
  let accessToken = "";
  let refreshToken = "";

  const register = async (body: Record<string, unknown>) =>
    await fetch(`${base}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const authorize = async (jwt?: string, params: Record<string, string> = {}) => {
    const url = new URL(`${base}/oauth/authorize`);
    const query = {
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "S256",
      resource,
      state: "xyz",
      ...params,
    };
    for (const [key, value] of Object.entries(query)) if (value) url.searchParams.set(key, value);
    return await fetch(url, { redirect: "manual", headers: jwt ? { authorization: `Bearer ${jwt}` } : {} });
  };
  // An anonymous authorize lands on `/signin?redirect=/oauth/consent?request=…`, a signed-in one on the consent page.
  const requestIdOf = (res: Response) => {
    const location = new URL(res.headers.get("location") ?? "", base);
    const redirect = location.searchParams.get("redirect");
    return (redirect ? new URL(redirect, base) : location).searchParams.get("request") ?? "";
  };
  const decide = async (decision: "approveOAuthConsent" | "denyOAuthConsent", requestId: string, jwt: string) =>
    await fetch(`${base}${getApiPrefix()}/${decision}/${requestId}`, {
      method: "POST",
      redirect: "manual",
      headers: { authorization: `Bearer ${jwt}` },
    });
  const token = async (fields: Record<string, string>) =>
    await fetch(`${base}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    });
  const mcp = async (body: object, jwt?: string) =>
    await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(jwt ? { authorization: `Bearer ${jwt}` } : {}) },
      body: JSON.stringify(body),
    });
  const revoke = async (fields: Record<string, string>) =>
    await fetch(`${base}/oauth/revoke`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    });
  const grant = async (asClient = clientId, jwt = owner.accessToken.jwt, params: Record<string, string> = {}) =>
    await json<TokenResponse>(
      await token({
        grant_type: "authorization_code",
        code: await approvedCode(asClient, jwt, params),
        code_verifier: verifier,
        redirect_uri: redirectUri,
        client_id: asClient,
      }),
    );
  const connections = async (jwt: string) =>
    await json<Connection[]>(
      await fetch(`${base}${getApiPrefix()}/listOAuthConnections`, { headers: { authorization: `Bearer ${jwt}` } }),
    );
  const grantedConnection = async () => {
    const before = new Set((await connections(owner.accessToken.jwt)).map((connection) => connection.sessionId));
    const fresh = await grant();
    const added = (await connections(owner.accessToken.jwt)).filter((connection) => !before.has(connection.sessionId));
    expect(added).toHaveLength(1);
    return { fresh, connection: added[0] };
  };
  const approvedCode = async (
    asClient = clientId,
    jwt = owner.accessToken.jwt,
    params: Record<string, string> = {},
  ) => {
    const requestId = requestIdOf(await authorize(jwt, { client_id: asClient, ...params }));
    const target = new URL((await decide("approveOAuthConsent", requestId, jwt)).headers.get("location") ?? "");
    return target.searchParams.get("code") ?? "";
  };
  const liveOauthService = async () => {
    const { metadata } = OauthService.prototype;
    const reached: { service?: OauthService } = {};
    OauthService.prototype.metadata = function (this: OauthService) {
      reached.service = this;
      return metadata.call(this);
    };
    try {
      await fetch(`${base}/.well-known/oauth-authorization-server`);
    } finally {
      OauthService.prototype.metadata = metadata;
    }
    expect(reached.service).toBeDefined();
    return reached.service as OauthService;
  };

  beforeAll(async () => {
    anonFetch = await getOrSetupSignalTestFetch<typeof sharedFetch>();
    owner = await userSpec.getUserAgentWithPassword();
    other = await userSpec.getUserAgentWithPassword();
    base = `http://localhost:${process.env.PORT}`;
    resource = `${base}/mcp`;
  });

  it("publishes authorization-server and protected-resource metadata that name each other", async () => {
    const server = await json<Record<string, unknown>>(await fetch(`${base}/.well-known/oauth-authorization-server`));
    expect(server.issuer).toBe(base);
    expect(server.authorization_endpoint).toBe(`${base}/oauth/authorize`);
    expect(server.token_endpoint).toBe(`${base}/oauth/token`);
    expect(server.registration_endpoint).toBe(`${base}/oauth/register`);
    expect(server.revocation_endpoint).toBe(`${base}/oauth/revoke`);
    expect(server.code_challenge_methods_supported).toEqual(["S256"]);
    expect(server.client_id_metadata_document_supported).toBe(true);
    const protectedResource = await json<Record<string, unknown>>(
      await fetch(`${base}/.well-known/oauth-protected-resource/mcp`),
    );
    expect(protectedResource.resource).toBe(resource);
    expect(protectedResource.authorization_servers).toEqual([base]);
  });

  it("challenges an anonymous MCP handshake now that an issuer is named", async () => {
    const res = await mcp(initialize);
    expect(res.status).toBe(401);
    const challengeHeader = res.headers.get("www-authenticate") ?? "";
    expect(challengeHeader).toContain(`resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`);
    expect(challengeHeader).not.toContain("error=");
  });

  it("registers a public client, Cursor's private scheme included, and refuses plain HTTP", async () => {
    const res = await register({
      client_name: "Probe",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      token_endpoint_auth_method: "none",
      application_type: "native",
    });
    expect(res.status).toBe(201);
    const registered = await json(res);
    clientId = registered.client_id;
    expect(clientId.startsWith("dcr_")).toBe(true);
    expect(registered.client_secret).toBeUndefined();
    const cursor = await register({ redirect_uris: ["cursor://anysphere.cursor-mcp/oauth/callback"] });
    expect(cursor.status).toBe(201);
    const plain = await register({ redirect_uris: ["http://app.example.com/callback"] });
    expect(plain.status).toBe(400);
    expect((await json(plain)).error).toBe("invalid_redirect_uri");
  });

  it("answers a bad request through the registered redirect and an unknown client with a page", async () => {
    const wrongMethod = await authorize(undefined, { code_challenge_method: "plain" });
    expect(wrongMethod.status).toBe(302);
    const target = new URL(wrongMethod.headers.get("location") ?? "");
    expect(target.origin + target.pathname).toBe(redirectUri);
    expect(target.searchParams.get("error")).toBe("invalid_request");
    expect(target.searchParams.get("state")).toBe("xyz");
    expect(target.searchParams.get("iss")).toBe(base);
    const unknown = await authorize(undefined, { client_id: "nobody" });
    expect(unknown.status).toBe(400);
    expect(unknown.headers.get("location")).toBeNull();
  });

  it("sends an anonymous browser to sign in and a signed-in one straight to consent", async () => {
    const anonymous = await authorize();
    expect(anonymous.status).toBe(302);
    const location = anonymous.headers.get("location") ?? "";
    expect(location.startsWith("/signin?redirect=")).toBe(true);
    expect(decodeURIComponent(location.split("redirect=")[1] ?? "")).toMatch(/^\/oauth\/consent\?request=/);
    const signedIn = await authorize(owner.accessToken.jwt);
    expect(signedIn.status).toBe(302);
    expect(signedIn.headers.get("location")).toMatch(/^\/oauth\/consent\?request=/);
  });

  it("binds a request to the first account that opens it and refuses every other", async () => {
    const requestId = requestIdOf(await authorize());
    const request = await owner.fetch.viewOAuthAuthorizationRequest(requestId);
    expect(request).toMatchObject({
      clientName: "Probe",
      redirectHost: "localhost:51234",
      isLoopbackRedirect: true,
      status: "pending",
    });
    await expect(other.fetch.viewOAuthAuthorizationRequest(requestId)).rejects.toThrow();
    await expect(anonFetch.viewOAuthAuthorizationRequest(requestId)).rejects.toThrow();
    const stolen = await decide("approveOAuthConsent", requestId, other.accessToken.jwt);
    expect(stolen.status).toBeGreaterThanOrEqual(400);
    expect(stolen.headers.get("location")).toBeNull();
  });

  it("denies through the redirect with access_denied, once", async () => {
    const requestId = requestIdOf(await authorize(owner.accessToken.jwt));
    const denied = await decide("denyOAuthConsent", requestId, owner.accessToken.jwt);
    expect(denied.status).toBe(302);
    const target = new URL(denied.headers.get("location") ?? "");
    expect(target.searchParams.get("error")).toBe("access_denied");
    expect(target.searchParams.get("state")).toBe("xyz");
    expect(target.searchParams.get("iss")).toBe(base);
    expect((await decide("approveOAuthConsent", requestId, owner.accessToken.jwt)).status).not.toBe(302);
  });

  it("approves once and exchanges the code once for tokens bound to the MCP resource", async () => {
    const requestId = requestIdOf(await authorize(owner.accessToken.jwt));
    const approved = await decide("approveOAuthConsent", requestId, owner.accessToken.jwt);
    expect(approved.status).toBe(302);
    const target = new URL(approved.headers.get("location") ?? "");
    expect(target.origin + target.pathname).toBe(redirectUri);
    code = target.searchParams.get("code") ?? "";
    expect(code).toBeTruthy();
    expect(target.searchParams.get("state")).toBe("xyz");
    expect(target.searchParams.get("iss")).toBe(base);
    expect((await decide("approveOAuthConsent", requestId, owner.accessToken.jwt)).status).not.toBe(302);

    const fields = {
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      client_id: clientId,
      resource,
    };
    const exchanged = await token(fields);
    expect(exchanged.status).toBe(200);
    expect(exchanged.headers.get("cache-control")).toBe("no-store");
    const tokens = await json<TokenResponse>(exchanged);
    expect(tokens.token_type).toBe("Bearer");
    expect(tokens.expires_in).toBe(3600);
    accessToken = tokens.access_token;
    refreshToken = tokens.refresh_token;
    expect(refreshToken).toBeTruthy();
    const claims = decode(accessToken);
    expect(claims.aud).toBe(resource);
    expect(claims.iss).toBe(base);
    expect(claims.client_id).toBe(clientId);
    expect(claims.sub).toBe(`user:${owner.user.id}`);
    expect(claims.tokenType).toBe("access");
    expect(claims.self.id).toBe(owner.user.id);
    expect(claims.scope).toBeUndefined();
    const reused = await token(fields);
    expect(reused.status).toBe(400);
    expect((await json(reused)).error).toBe("invalid_grant");
  });

  it("requires the token request to repeat a redirect_uri the authorization request carried", async () => {
    const exchange = async (fields: Record<string, string>) =>
      await token({
        grant_type: "authorization_code",
        code: await approvedCode(),
        code_verifier: verifier,
        client_id: clientId,
        ...fields,
      });
    expect((await json(await exchange({}))).error).toBe("invalid_grant");
    expect((await json(await exchange({ redirect_uri: "http://localhost:51234/elsewhere" }))).error).toBe(
      "invalid_grant",
    );
    expect((await exchange({ redirect_uri: redirectUri })).status).toBe(200);
  });

  it("lets the token request omit redirect_uri when the authorization request did too", async () => {
    const omitted = await token({
      grant_type: "authorization_code",
      code: await approvedCode(clientId, owner.accessToken.jwt, { redirect_uri: "" }),
      code_verifier: verifier,
      client_id: clientId,
    });
    expect(omitted.status).toBe(200);
  });

  it("spends a code on a failed PKCE check so the right verifier cannot follow", async () => {
    const stolenCode = await approvedCode();
    const fields = {
      grant_type: "authorization_code",
      code: stolenCode,
      redirect_uri: redirectUri,
      client_id: clientId,
    };
    const wrong = await token({ ...fields, code_verifier: "x".repeat(43) });
    expect(wrong.status).toBe(400);
    expect((await json(wrong)).error).toBe("invalid_grant");
    const right = await token({ ...fields, code_verifier: verifier });
    expect((await json(right)).error).toBe("invalid_grant");
  });

  it("lets the token through /mcp, and a first-party or forged token no longer", async () => {
    const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    const listed = await mcp(list, accessToken);
    expect(listed.status).toBe(200);
    const names = (await json<ToolResult>(listed)).result.tools.map((tool) => tool.name);
    expect(names).toContain("myAccountId");
    const called = await json<ToolResult>(
      await mcp(
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "myAccountId", arguments: {} } },
        accessToken,
      ),
    );
    expect(called.result.isError).toBe(false);
    expect(typeof called.result.content[0].text).toBe("string");
    expect(called.result.content[0].text.length).toBeGreaterThan(0);
    const firstParty = await mcp(list, owner.accessToken.jwt);
    expect(firstParty.status).toBe(401);
    expect((await json(firstParty)).error_description).toContain("names no resource");
    //? The last letter of a signature holds two bits nobody reads, so one that ended in "xw" stayed valid as "xx".
    const signature = accessToken.lastIndexOf(".") + 1;
    const letter = accessToken[signature] === "A" ? "B" : "A";
    const forged = await mcp(list, accessToken.slice(0, signature) + letter + accessToken.slice(signature + 1));
    expect(forged.status).toBe(401);
    expect((await json(forged)).error_description).toContain("could not be verified");
  });

  it("rotates the refresh token, and honours a second use inside the grace window as a client holding it twice", async () => {
    const refreshed = await token({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId });
    expect(refreshed.status).toBe(200);
    const tokens = await json<TokenResponse>(refreshed);
    expect(tokens.refresh_token).not.toBe(refreshToken);
    expect(decode(tokens.access_token).aud).toBe(resource);
    // Claude Code refreshes from two connections within the same second; the second is not theft and gets its own
    // rotation. Reuse past the window revokes the family — `refreshSession.test.ts` pins that with a moved clock.
    const twice = await token({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId });
    expect(twice.status).toBe(200);
    const sibling = await json<TokenResponse>(twice);
    expect(sibling.refresh_token).not.toBe(tokens.refresh_token);
    for (const live of [tokens.refresh_token, sibling.refresh_token]) {
      const next = await token({ grant_type: "refresh_token", refresh_token: live, client_id: clientId });
      expect(next.status).toBe(200);
    }
  });

  it("refreshes a connected app for the resource the server has now, and one on another resource for its own", async () => {
    const { oauthOption } = await liveOauthService();
    const before = { resource: oauthOption.resource, extraResourcePaths: oauthOption.extraResourcePaths };
    const extra = `${base}/files/mcp`;
    const refreshed = async ({ refresh_token }: TokenResponse, named: Record<string, string> = {}) =>
      await token({ grant_type: "refresh_token", refresh_token, client_id: clientId, ...named });
    try {
      oauthOption.extraResourcePaths = ["/files/mcp"];
      const main = await grant();
      const onExtra = await grant(clientId, owner.accessToken.jwt, { resource: extra });
      expect([main, onExtra].map(({ access_token }) => decode(access_token).aud)).toEqual([resource, extra]);

      Object.assign(oauthOption, { resource: `${base}/tools/mcp`, extraResourcePaths: [] });
      const moved = await json<TokenResponse>(await refreshed(main, { resource: `${base}/tools/mcp` }));
      expect(decode(moved.access_token).aud).toBe(`${base}/tools/mcp`);
      const kept = await json<TokenResponse>(await refreshed(onExtra));
      expect(decode(kept.access_token).aud).toBe(extra);
      expect((await json(await refreshed(kept, { resource: `${base}/tools/mcp` }))).error).toBe("invalid_target");
    } finally {
      Object.assign(oauthOption, before);
    }
  });

  it("refuses a refresh token presented by another client, and an unknown client outright", async () => {
    const fresh = await json<TokenResponse>(
      await token({
        grant_type: "authorization_code",
        code: await approvedCode(),
        code_verifier: verifier,
        redirect_uri: redirectUri,
        client_id: clientId,
      }),
    );
    const otherClient = (await json(await register({ redirect_uris: [redirectUri] }))).client_id;
    const crossed = await token({
      grant_type: "refresh_token",
      refresh_token: fresh.refresh_token,
      client_id: otherClient,
    });
    expect((await json(crossed)).error).toBe("invalid_grant");
    // The refusal is decided before the rotation, so the legitimate client's token is not spent by it.
    const own = await token({ grant_type: "refresh_token", refresh_token: fresh.refresh_token, client_id: clientId });
    expect(own.status).toBe(200);
    const unknown = await token({ grant_type: "refresh_token", refresh_token: "r", client_id: "dcr_nobody" });
    expect(unknown.status).toBe(401);
    expect((await json(unknown)).error).toBe("invalid_client");
  });

  it("answers 503 while the account cannot be read, and the same refresh token or code works once it can", async () => {
    const fresh = await grant();
    const { userModel } = getLiveService<srv.UserService>("user");
    const code = await approvedCode();
    const requests: Record<string, string>[] = [
      { grant_type: "refresh_token", refresh_token: fresh.refresh_token, client_id: clientId },
      {
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
        client_id: clientId,
      },
    ];
    const reads = spyOn(userModel.User, "pickById").mockImplementation(async () => {
      throw new Error("Connection terminated unexpectedly");
    });
    try {
      for (const request of requests) {
        const away = await token(request);
        expect([away.status, (await json(away)).error]).toEqual([503, "temporarily_unavailable"]);
        expect(Number(away.headers.get("retry-after"))).toBeGreaterThan(0);
      }
    } finally {
      reads.mockRestore();
    }
    setSystemTime(dayjs().add(40, "second").toDate());
    try {
      for (const request of requests) expect((await token(request)).status).toBe(200);
    } finally {
      setSystemTime();
    }
  });

  it("answers 503 while the token's session cannot be rotated, and tells no client to drop its tokens", async () => {
    const fresh = await grant();
    const { userModel } = getLiveService<srv.UserService>("user");
    const writes = spyOn(userModel.userCache, "set").mockImplementation(async () => {
      throw new Error("Connection is closed");
    });
    const request = { grant_type: "refresh_token", refresh_token: fresh.refresh_token, client_id: clientId };
    try {
      expect((await token(request)).status).toBe(503);
    } finally {
      writes.mockRestore();
    }
    expect((await token(request)).status).toBe(200);
  });

  it("answers a member who left or was restricted with invalid_grant", async () => {
    const leaving = await userSpec.getUserAgentWithPassword();
    const fresh = await grant(clientId, leaving.accessToken.jwt);
    const code = await approvedCode(clientId, leaving.accessToken.jwt);
    const { userModel } = getLiveService<srv.UserService>("user");
    await userModel.User.updateById(leaving.user.id, { status: "restricted" });
    const request = { grant_type: "refresh_token", refresh_token: fresh.refresh_token, client_id: clientId };
    const refused = await token(request);
    expect([refused.status, (await json(refused)).error]).toEqual([400, "invalid_grant"]);
    await userModel.User.removeById(leaving.user.id);
    expect((await json(await token(request))).error).toBe("invalid_grant");
    const exchanged = await token({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      client_id: clientId,
    });
    expect((await json(exchanged)).error).toBe("invalid_grant");
  });

  it("keeps a registration for as long as its tokens are refreshed, and drops one nobody uses after ninety days", async () => {
    const used = (await json(await register({ redirect_uris: [redirectUri] }))).client_id;
    const unused = (await json(await register({ redirect_uris: [redirectUri] }))).client_id;
    const start = dayjs();
    let live = (await grant(used)).refresh_token;
    const { clients } = await liveOauthService();
    const shared = await clients.get(clientId);
    try {
      for (let day = 15; day <= 180; day += 15) {
        setSystemTime(start.add(day, "day").toDate());
        const refreshed = await token({ grant_type: "refresh_token", refresh_token: live, client_id: used });
        expect([day, refreshed.status]).toEqual([day, 200]);
        live = (await json<TokenResponse>(refreshed)).refresh_token;
      }
      const forgotten = await token({ grant_type: "refresh_token", refresh_token: "r", client_id: unused });
      expect([forgotten.status, (await json(forgotten)).error]).toEqual([401, "invalid_client"]);
    } finally {
      setSystemTime();
      //? A write to Redis clears what has run out by the clock of the server, so the client of the other tests went too.
      if (shared) await clients.set(clientId, shared, { expireAt: dayjs().add(1, "day") });
    }
  });

  describe("a client known by its metadata document", () => {
    const documentUrl = "https://claude.example.com/oauth/client-metadata";
    const described = {
      client_id: documentUrl,
      client_name: "Hosted",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      token_endpoint_auth_method: "none",
    };
    const served = (body: object) => () => Response.json(body, { headers: { "cache-control": "max-age=300" } });
    const host = { answer: served(described) as () => Response, asked: 0 };
    const start = dayjs();
    const refreshing = async (refreshToken: string) =>
      await token({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: documentUrl });
    const { read } = OAuthClientIdMetadata;
    let live: TokenResponse;

    const later = (amount: number, unit: "minute" | "day") => {
      setSystemTime(dayjs().add(amount, unit).toDate());
    };

    beforeAll(() => {
      OAuthClientIdMetadata.read = async (id, options) =>
        await read.call(OAuthClientIdMetadata, id, {
          ...options,
          resolve: async () => [{ address: "93.184.216.34" }],
          fetchImpl: async () => {
            host.asked += 1;
            return host.answer();
          },
        });
    });
    beforeEach(async () => {
      setSystemTime(start.toDate());
      host.answer = served(described);
      const service = await liveOauthService();
      for (const map of [service.clients, service.documentCopies, service.documentFailures])
        await map.delete(documentUrl);
      live = await grant(documentUrl);
      host.asked = 0;
    });
    afterAll(() => {
      OAuthClientIdMetadata.read = read;
      setSystemTime();
    });

    it("keeps its people connected while the document cannot be read, asking for it twice a minute at most", async () => {
      for (const answer of [
        () => new Response("upstream error", { status: 503 }),
        () => {
          throw new Error("ECONNREFUSED");
        },
      ]) {
        later(6, "minute");
        host.answer = answer;
        host.asked = 0;
        for (let nth = 0; nth < 3; nth += 1) {
          const refreshed = await refreshing(live.refresh_token);
          expect(refreshed.status).toBe(200);
          live = await json<TokenResponse>(refreshed);
        }
        expect(host.asked).toBe(1);
        later(1, "minute");
        const together = await Promise.all([1, 2, 3].map(async () => await refreshing(live.refresh_token)));
        expect(together.map(({ status }) => status)).toEqual([200, 200, 200]);
        expect(host.asked).toBe(2);
        live = await json<TokenResponse>(together[0] as Response);
      }
      expect((await revoke({ token: live.refresh_token, client_id: documentUrl })).status).toBe(200);
      expect((await json(await refreshing(live.refresh_token))).error).toBe("invalid_grant");
    });

    it("starts no new sign-in from the copy, and says to try again", async () => {
      later(6, "minute");
      host.answer = () => new Response("upstream error", { status: 503 });
      const asked = await authorize(owner.accessToken.jwt, { client_id: documentUrl });
      expect([asked.status, asked.headers.get("location")]).toEqual([503, null]);
      expect(await asked.text()).toContain("Try again in a minute");
    });

    it("answers 503 to a client it holds no copy of, and keeps a copy for as long as a refresh token lives", async () => {
      const service = await liveOauthService();
      await service.documentCopies.delete(documentUrl);
      later(6, "minute");
      host.answer = () => new Response("upstream error", { status: 503 });
      const away = await refreshing(live.refresh_token);
      expect([away.status, (await json(away)).error, away.headers.get("retry-after")]).toEqual([
        503,
        "temporarily_unavailable",
        "30",
      ]);
      later(1, "minute");
      host.answer = served(described);
      expect((await refreshing(live.refresh_token)).status).toBe(200);
      expect(await service.documentCopies.get(documentUrl)).toBeDefined();
      later(service.securityService.refreshTokenDays, "day");
      expect(await service.documentCopies.get(documentUrl)).toBeUndefined();
    });

    it("takes from a client at once what its document no longer gives, and no later outage brings it back", async () => {
      const service = await liveOauthService();
      const moved = ["http://localhost:51234/moved"];
      later(6, "minute");
      host.answer = served({ ...described, redirect_uris: moved });
      const former = await authorize(owner.accessToken.jwt, { client_id: documentUrl });
      expect([former.status, former.headers.get("location")]).toEqual([400, null]);
      expect((await service.documentCopies.get(documentUrl))?.redirectUris).toEqual(moved);

      later(6, "minute");
      host.answer = () => new Response("gone", { status: 404 });
      const refused = await refreshing(live.refresh_token);
      expect([refused.status, (await json(refused)).error]).toEqual([401, "invalid_client"]);
      host.answer = () => new Response("upstream error", { status: 503 });
      expect((await refreshing(live.refresh_token)).status).toBe(503);
    });

    it("gets a refresh token unless its document names grants that leave it out", async () => {
      for (const [grant_types, isGiven] of [
        [undefined, true],
        [["authorization_code"], false],
      ] as const) {
        later(6, "minute");
        host.answer = served({ ...described, grant_types });
        expect(typeof (await grant(documentUrl)).refresh_token).toBe(isGiven ? "string" : "undefined");
      }
    });

    it("is named in the account's list of apps after its document's own lifetime", async () => {
      later(6, "minute");
      const listed = (await connections(owner.accessToken.jwt)).filter((app) => app.clientId === documentUrl);
      expect(listed.map((app) => app.clientName)).toContain("Hosted");
    });
  });

  it("hands a refresh token to a client that names no grants, and to one an earlier version kept as naming only the code", async () => {
    const registered = await json<{ client_id: string; grant_types: string[] }>(
      await register({ redirect_uris: [redirectUri] }),
    );
    expect(registered.grant_types).toEqual(["authorization_code", "refresh_token"]);
    const refreshed = async () => {
      const { refresh_token } = await grant(registered.client_id);
      return (await token({ grant_type: "refresh_token", refresh_token, client_id: registered.client_id })).status;
    };
    expect(await refreshed()).toBe(200);

    const { clients } = await liveOauthService();
    const kept = await clients.get(registered.client_id);
    if (!kept) throw new Error("the registration is missing");
    await clients.set(
      registered.client_id,
      Object.assign(kept, { grantTypes: ["authorization_code"], grantsKnown: false }),
    );
    expect(await refreshed()).toBe(200);
  });

  it("hands no refresh token to a client whose grants leave it out, whose connection ends with its token", async () => {
    const plain = await json<{ client_id: string; grant_types: string[] }>(
      await register({ redirect_uris: [redirectUri], client_name: "Plain", grant_types: ["authorization_code"] }),
    );
    expect(plain.grant_types).toEqual(["authorization_code"]);
    const granted = await grant(plain.client_id);
    expect(granted.refresh_token).toBeUndefined();
    const { sid } = decode(granted.access_token);
    const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    expect((await mcp(list, granted.access_token)).status).toBe(200);
    const sessionIds = async () => (await connections(owner.accessToken.jwt)).map(({ sessionId }) => sessionId);
    expect(await sessionIds()).toContain(sid);
    setSystemTime(
      dayjs()
        .add(granted.expires_in - 60, "second")
        .toDate(),
    );
    try {
      expect(await sessionIds()).toContain(sid);
      setSystemTime(dayjs().add(2, "minute").toDate());
      const signedIn = { self: { id: owner.user.id } } as unknown as SerAccount;
      const later = await (await liveOauthService()).listConnections(signedIn);
      expect(later.map(({ sessionId }) => sessionId)).not.toContain(sid);
    } finally {
      setSystemTime();
    }
    const second = await grant(plain.client_id);
    expect((await revoke({ token: second.access_token, client_id: plain.client_id })).status).toBe(200);
    expect((await mcp(list, second.access_token)).status).toBe(401);
  });

  it("answers its refresh token at refreshJwt as an unknown one, and the client keeps refreshing with it", async () => {
    const fresh = await grant();
    const refused = "shared.error.invalidRefreshToken";
    await expect(anonFetch.refreshJwt("not-a-refresh-token")).rejects.toThrow(refused);
    await expect(anonFetch.refreshJwt(fresh.refresh_token)).rejects.toThrow(refused);
    await expect(owner.fetch.refreshJwt(fresh.refresh_token)).rejects.toThrow(refused);
    const rotated = await token({
      grant_type: "refresh_token",
      refresh_token: fresh.refresh_token,
      client_id: clientId,
    });
    expect(rotated.status).toBe(200);
    const live = await json<TokenResponse>(rotated);
    expect(decode(live.access_token).client_id).toBe(clientId);
    // The rotated-away token is refused the same way, not read as a reuse that signs the account out everywhere.
    await expect(anonFetch.refreshJwt(fresh.refresh_token)).rejects.toThrow(refused);
    const next = await token({ grant_type: "refresh_token", refresh_token: live.refresh_token, client_id: clientId });
    expect(next.status).toBe(200);
    const browser = await other.fetch.refreshJwt(other.accessToken.refreshToken);
    expect(browser.jwt).toBeTruthy();
    expect(decode(browser.jwt).aud).toBeUndefined();
    expect(decode(browser.jwt).client_id).toBeUndefined();
    await expect(owner.fetch.listOAuthConnections()).resolves.toBeDefined();
  });

  it("refuses consent from an admin-only session unless the app allows an admin subject", async () => {
    const admin = await adminSpec.getAdminAgentWithInitialize();
    const requestId = requestIdOf(await authorize(admin.accessToken.jwt));
    await expect(admin.fetch.viewOAuthAuthorizationRequest(requestId)).rejects.toThrow(
      "oauth.error.adminSubjectNotAllowed",
    );
    expect((await decide("approveOAuthConsent", requestId, admin.accessToken.jwt)).status).toBe(403);

    const { oauthOption } = await liveOauthService();
    oauthOption.allowAdminSubject = true;
    let refreshToken = "";
    try {
      const adminGrant = await grant(clientId, admin.accessToken.jwt);
      expect(decode(adminGrant.access_token).sub).toBe(`admin:${admin.admin.id}`);
      await expect(anonFetch.refreshAdminJwt(adminGrant.refresh_token)).rejects.toThrow(
        "shared.error.invalidRefreshToken",
      );
      refreshToken = adminGrant.refresh_token;
    } finally {
      oauthOption.allowAdminSubject = false;
    }
    // Turning the option off ends the admin grants already issued at their next refresh.
    const refreshed = await token({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId });
    expect((await json(refreshed)).error).toBe("invalid_grant");
  });

  it("lists the account's connected apps to the browser, one per grant", async () => {
    const { connection } = await grantedConnection();
    expect(connection).toMatchObject({ clientId, clientName: "Probe", isCurrent: false });
    expect(connection.createdAt).toBeTruthy();
    const fromBrowser = await connections(owner.accessToken.jwt);
    expect(fromBrowser.every((listed) => listed.clientId && !listed.isCurrent)).toBe(true);
    expect(await connections(other.accessToken.jwt)).toEqual([]);
  });

  it("refuses an agent's token at an mcp: false endpoint over HTTP, and serves it the published ones", async () => {
    const { fresh } = await grantedConnection();
    const offShelf = await fetch(`${base}${getApiPrefix()}/listOAuthConnections`, {
      headers: { authorization: `Bearer ${fresh.access_token}` },
    });
    expect(offShelf.status).toBe(403);
    const agentFetch = owner.fetch.clone({ jwt: fresh.access_token }) as typeof sharedFetch;
    await expect(agentFetch.listOAuthConnections()).rejects.toThrow("shared.error.agentTokenNotAllowed");
    await expect(agentFetch.myAccountId()).resolves.toBeTruthy();
    const called = await json<ToolResult>(
      await mcp(
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "myAccountId", arguments: {} } },
        fresh.access_token,
      ),
    );
    expect(called.result.isError).toBe(false);
  });

  it("revokes a grant through RFC 7009 for its own client only, and answers 200 either way", async () => {
    const fresh = await grant();
    const otherClient = (await json(await register({ redirect_uris: [redirectUri] }))).client_id;
    // Another client handing over a token it does not own: 200, and nothing happens.
    expect((await revoke({ token: fresh.refresh_token, client_id: otherClient })).status).toBe(200);
    const rotated = await token({
      grant_type: "refresh_token",
      refresh_token: fresh.refresh_token,
      client_id: clientId,
    });
    expect(rotated.status).toBe(200);
    const live = await json<TokenResponse>(rotated);
    // The owner revoking with the refresh token closes the lineage: the refresh dies and so does the access token.
    expect(
      (await revoke({ token: live.refresh_token, token_type_hint: "refresh_token", client_id: clientId })).status,
    ).toBe(200);
    const dead = await token({ grant_type: "refresh_token", refresh_token: live.refresh_token, client_id: clientId });
    expect((await json(dead)).error).toBe("invalid_grant");
    const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    expect((await mcp(list, live.access_token)).status).toBe(401);
    expect((await mcp(list, fresh.access_token)).status).toBe(401);
    // A REST call on the revoked token is anonymous again.
    const rest = await fetch(`${base}${getApiPrefix()}/listOAuthConnections`, {
      headers: { authorization: `Bearer ${live.access_token}` },
    });
    expect(rest.status).toBe(401);
    // An unknown token and an unknown client are told apart only by client authentication, as the RFC asks.
    expect((await revoke({ token: "nothing", client_id: clientId })).status).toBe(200);
    expect((await revoke({ token: "nothing", client_id: "dcr_nobody" })).status).toBe(401);
  });

  it("keeps a revoked grant's lineage refused once an access token's lifetime has passed", async () => {
    const fresh = await grant();
    const { sid } = decode(fresh.access_token);
    expect((await revoke({ token: fresh.refresh_token, client_id: clientId })).status).toBe(200);
    await RevokedSessions.markRevoked([sid], dayjs().add(1, "minute"));
    setSystemTime(
      dayjs()
        .add(fresh.expires_in + 60, "second")
        .toDate(),
    );
    try {
      expect(await RevokedSessions.has(sid)).toBe(true);
    } finally {
      setSystemTime();
    }
  });

  it("revokes a grant by its access token too", async () => {
    const fresh = await grant();
    expect(
      (await revoke({ token: fresh.access_token, token_type_hint: "access_token", client_id: clientId })).status,
    ).toBe(200);
    expect((await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }, fresh.access_token)).status).toBe(401);
    const dead = await token({ grant_type: "refresh_token", refresh_token: fresh.refresh_token, client_id: clientId });
    expect((await json(dead)).error).toBe("invalid_grant");
  });

  it("lets the account's owner disconnect an app from the browser, and nobody else", async () => {
    const { fresh, connection } = await grantedConnection();
    await expect(other.fetch.revokeOAuthConnection(connection.sessionId)).resolves.toBe(false);
    expect((await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }, fresh.access_token)).status).toBe(200);
    await expect(owner.fetch.revokeOAuthConnection(connection.sessionId)).resolves.toBe(true);
    await expect(owner.fetch.revokeOAuthConnection(connection.sessionId)).resolves.toBe(false);
    expect((await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }, fresh.access_token)).status).toBe(401);
    expect((await connections(owner.accessToken.jwt)).some((c) => c.sessionId === connection.sessionId)).toBe(false);
    // The browser session that did the disconnecting is untouched.
    await expect(owner.fetch.listOAuthConnections()).resolves.toBeDefined();
  });

  it("refuses a consent decision or a disconnect made with an agent's own token", async () => {
    const { fresh, connection } = await grantedConnection();
    const requestId = requestIdOf(await authorize(owner.accessToken.jwt));
    expect((await decide("approveOAuthConsent", requestId, fresh.access_token)).status).toBe(403);
    expect((await decide("denyOAuthConsent", requestId, fresh.access_token)).status).toBe(403);
    const cut = await fetch(`${base}${getApiPrefix()}/revokeOAuthConnection/${connection.sessionId}`, {
      method: "POST",
      headers: { authorization: `Bearer ${fresh.access_token}` },
    });
    expect(cut.status).toBe(403);
    await expect(owner.fetch.revokeOAuthConnection(connection.sessionId)).resolves.toBe(true);
  });

  it("ends trying client secrets with one token, and leaves the client that holds another alone", async () => {
    const secretive = await json(
      await register({ redirect_uris: [redirectUri], token_endpoint_auth_method: "client_secret_post" }),
    );
    const { client_id, client_secret } = secretive;
    const code = await approvedCode(client_id);
    const tried = async (secret: string) =>
      await token({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
        client_id,
        client_secret: secret,
      });
    const statuses: number[] = [];
    while (statuses.at(-1) !== 429 && statuses.length < 30)
      statuses.push((await tried(`guess-${statuses.length}`)).status);
    expect(statuses.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => 401));
    expect(statuses.at(-1)).toBe(429);
    const own = { code_verifier: verifier, redirect_uri: redirectUri, client_id, client_secret };
    const behaving = await token({ ...own, grant_type: "authorization_code", code: await approvedCode(client_id) });
    expect(behaving.status).toBe(200);
  });

  it("refuses an address that keeps guessing tokens, and no client behind it that holds one", async () => {
    const fresh = await grant();
    const another = await grant();
    const waitingCode = await approvedCode();
    const guesses = [
      async (idx: number) =>
        await token({ grant_type: "refresh_token", refresh_token: `r${idx}`, client_id: clientId }),
      async (idx: number) =>
        await token({
          grant_type: "authorization_code",
          code: `c${idx}`,
          code_verifier: verifier,
          client_id: clientId,
        }),
      async (idx: number) => await revoke({ token: `t${idx}`, client_id: clientId }),
      async () => await revoke({ token: fresh.refresh_token, client_id: "dcr_nobody" }),
    ];
    const refused: Response[] = [];
    for (let idx = 0; refused.length < guesses.length && idx < 400; idx++) {
      const answer = await guesses[refused.length](idx);
      if (answer.status === 429) refused.push(answer);
    }
    expect(refused).toHaveLength(guesses.length);
    for (const answer of refused) {
      expect(Number(answer.headers.get("retry-after"))).toBeGreaterThan(0);
      expect((await json(answer)).error).toBe("too_many_requests");
    }
    const rotated = await token({
      grant_type: "refresh_token",
      refresh_token: fresh.refresh_token,
      client_id: clientId,
    });
    expect(rotated.status).toBe(200);
    const exchanged = await token({
      grant_type: "authorization_code",
      code: waitingCode,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      client_id: clientId,
    });
    expect(exchanged.status).toBe(200);
    expect((await revoke({ token: another.refresh_token, client_id: clientId })).status).toBe(200);
    expect((await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }, another.access_token)).status).toBe(401);
  });
});
