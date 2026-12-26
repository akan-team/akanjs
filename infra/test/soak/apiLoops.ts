import { createHash, randomBytes } from "node:crypto";
import { SoakClient } from "./SoakClient";
import type { SoakLoop } from "./soakLoops";
import { SoakServer } from "./SoakServer";

const password = "soak-Password-1";
const redirectUri = "http://localhost:51234/callback";
const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");

interface Tokens {
  jwt: string;
  refreshToken: string;
}

/** An address no visitor before had, so that a limit per address counts one visitor and a map of them would show. */
const addressOf = (n: number) => ({ "x-forwarded-for": `203.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}` });

class Members {
  readonly #client: SoakClient;
  constructor(client: SoakClient) {
    this.#client = client;
  }

  async #post<T>(n: number, path: string, body: unknown = {}): Promise<T> {
    return JSON.parse(
      await this.#client.post(`/api/${path}`, body, { headers: { ...addressOf(n), "x-akan-session-tokens": "body" } }),
    ) as T;
  }

  accountIdOf(n: number) {
    return `soak-${n}@signup.test`;
  }

  async signUp(n: number): Promise<Tokens> {
    const accountId = this.accountIdOf(n);
    const { userId, signupToken } = await this.#post<{ userId: string; signupToken: string }>(
      n,
      "user/generatePrepareUser",
    );
    await this.#post(n, "user/setAccountIdInPrepareUser", { userId, accountId, signupToken });
    await this.#post(n, "user/requestEmailCodeInPrepareUser", { userId, signupToken });
    await this.#post(n, "user/verifyEmailInPrepareUser", {
      userId,
      emailCode: SoakServer.emailCode,
      signupToken,
    });
    await this.#post(n, "user/setPasswordInPrepareUser", { userId, accountId, password, signupToken });
    return await this.#post<Tokens>(n, `user/activateUser/${userId}`, { signupToken });
  }

  async signIn(n: number, accountId: string): Promise<Tokens> {
    return await this.#post<Tokens>(n, "user/signinWithPassword", { accountId, password });
  }

  async refresh(n: number, refreshToken: string): Promise<Tokens> {
    return await this.#post<Tokens>(n, "user/refreshJwt", { refreshToken });
  }

  async signOut(n: number, refreshToken: string) {
    return await this.#post(n, "user/signoutUser", { refreshToken });
  }
}

const mcpHeaders = { "content-type": "application/json", accept: "application/json, text/event-stream" };

/** What the callers of `apiServer.ts` do. */
//? The size `startFileUpload` gives a file's parts. Only the second is sent, whose size is what the file says.
const firstPart = 8 * 1024 * 1024;

export const apiLoops = async (origin: string): Promise<SoakLoop[]> => {
  const client = new SoakClient(origin);
  const members = new Members(client);
  const { jwt } = await members.signUp(0);
  const bearer = { authorization: `Bearer ${jwt}` };
  const uploaders: { authorization: string }[] = [];
  for (let idx = 0; idx < 10; idx += 1)
    uploaders.push({ authorization: `Bearer ${(await members.signUp(1_000_000 + idx)).jwt}` });
  const registerClient = async (n: number) =>
    JSON.parse(
      await client.post(
        "/oauth/register",
        {
          client_name: `Soak ${n}`,
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
        },
        { headers: addressOf(n), expect: [200, 201] },
      ),
    ) as { client_id: string };
  const authorize = async (n: number, clientId: string, headers: Record<string, string> = {}) => {
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "S256",
      resource: `${origin}/mcp`,
      state: String(n),
    });
    return await client.redirect(`/oauth/authorize?${query}`, { headers: { ...addressOf(n), ...headers } });
  };
  const connect = async (n: number) => {
    const { client_id } = await registerClient(n);
    const requestId = (await authorize(n, client_id, bearer)).searchParams.get("request") ?? "";
    const approved = await client.redirect(`/api/approveOAuthConsent/${requestId}`, {
      method: "POST",
      headers: bearer,
    });
    const { access_token } = JSON.parse(
      await client.read("/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", ...addressOf(n) },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: approved.searchParams.get("code") ?? "",
          redirect_uri: redirectUri,
          client_id,
          code_verifier: verifier,
        }).toString(),
      }),
    ) as { access_token: string };
    return access_token;
  };
  const mcpTokens: string[] = [];
  for (let idx = 0; idx < 20; idx += 1) mcpTokens.push(await connect(2_000_000 + idx));
  const mcp = async (n: number, method: string, params: object = {}) =>
    await client.read("/mcp", {
      method: "POST",
      headers: { ...mcpHeaders, ...addressOf(n), authorization: `Bearer ${mcpTokens[n % mcpTokens.length]}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: n, method, params }),
    });
  const initialize = {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "soak", version: "0" },
  };
  return [
    { name: "nothing", width: 8, visit: async () => await client.read("/api/soakPing") },
    {
      name: "call from an address of its own",
      width: 8,
      visit: async (n) => await client.read("/api/soakPing", { headers: addressOf(n) }),
    },
    {
      name: "call signed in",
      width: 8,
      visit: async () => await client.read("/api/user/getSelf", { headers: bearer }),
    },
    {
      name: "call with a token of nobody",
      width: 8,
      visit: async (n) =>
        await client.read("/api/user/getSelf", { headers: { authorization: `Bearer a.${n}.b` }, expect: [200, 401] }),
    },
    { name: "kept answer", width: 8, visit: async (n) => await client.read(`/api/soakKept/text-${n}`) },
    { name: "shared answer", width: 8, visit: async (n) => await client.read(`/api/soakShared/text-${n >> 2}`) },
    {
      name: "limited call",
      width: 8,
      visit: async (n) => await client.read("/api/soakLimited", { headers: addressOf(n), expect: [200, 429] }),
    },
    {
      name: "call with a key to run it once",
      width: 8,
      visit: async (n) =>
        await client.post("/api/soakOnce", { n }, { headers: { ...bearer, "idempotency-key": `soak-${n}` } }),
    },
    {
      name: "call given up",
      width: 8,
      visit: async (n) => await client.cut("/api/soakSlow", { after: n % 20 }),
    },
    {
      name: "call past its deadline",
      width: 8,
      visit: async () => await client.read("/api/soakLate", { expect: [504] }),
    },
    { name: "broken call", width: 8, visit: async (n) => await client.read(`/api/soakBroken/${n}`, { expect: [500] }) },
    {
      name: "error report of a browser",
      width: 8,
      visit: async (n) =>
        await client.read("/_akan/client-report", {
          method: "POST",
          body: JSON.stringify({ kind: "error", message: `Soak ${n}`, url: `${origin}/en/${n}` }),
          headers: { "content-type": "application/json", origin, ...addressOf(n) },
          expect: [200, 202, 204],
        }),
    },
    { name: "stream", width: 8, visit: async () => await client.read("/api/soakBytes/10") },
    {
      name: "stream cut at its first bytes",
      width: 8,
      visit: async () => await client.cut("/api/soakBytes/10", { after: "first-bytes" }),
    },
    {
      name: "agent turn",
      width: 8,
      visit: async (n) =>
        await client.read("/api/runAgentTurn", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "text/event-stream", ...addressOf(n) },
          body: JSON.stringify({ messages: [{ role: "user", text: `hi ${n}` }], tools: [], context: [] }),
        }),
    },
    {
      name: "agent turn given up",
      width: 8,
      visit: async (n) => {
        const body = JSON.stringify({ messages: [{ role: "user", text: `hi ${n}` }], tools: [], context: [] });
        await client.cut("/api/runAgentTurn", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "text/event-stream",
            "content-length": String(body.length),
            ...addressOf(n),
          },
          body,
          after: "first-bytes",
        });
      },
    },
    { name: "job", width: 8, visit: async (n) => await client.post("/api/soakLater", { n: 2 * n }) },
    { name: "job that fails", width: 8, visit: async (n) => await client.post("/api/soakLater", { n: 2 * n + 1 }) },
    {
      name: "socket signed in, in a room of its own",
      width: 8,
      visit: async (n) =>
        await client.socket(
          "/api/ws",
          [
            { key: "soakRoom", data: [`room-${n}`], subscribe: true },
            { key: "soakTell", data: [n] },
          ],
          2,
          { ...bearer, ...addressOf(n) },
        ),
    },
    {
      name: "mcp client that never ends its session",
      width: 4,
      visit: async (n) => {
        await mcp(n, "initialize", initialize);
        await mcp(n, "tools/list");
      },
    },
    { name: "sign-up", width: 4, visit: async (n) => await members.signUp(n) },
    {
      name: "sign-in, renewal and sign-out",
      width: 4,
      visit: async (n) => {
        const { refreshToken } = await members.signIn(n, members.accountIdOf(0));
        const renewed = await members.refresh(n, refreshToken);
        await members.signOut(n, renewed.refreshToken);
      },
    },
    {
      name: "sign-in with a wrong password",
      width: 4,
      visit: async (n) =>
        await client.post(
          "/api/user/signinWithPassword",
          { accountId: `nobody-${n}@signup.test`, password },
          { headers: addressOf(n), expect: [400, 401, 403] },
        ),
    },
    {
      name: "OAuth client that asks and never comes back",
      width: 4,
      visit: async (n) => {
        const { client_id } = await registerClient(n);
        await authorize(n, client_id);
      },
    },
    { name: "OAuth client that comes for its token", width: 4, visit: async (n) => await connect(n) },
    {
      name: "upload in parts that stops",
      width: 4,
      visit: async (n) => {
        const { key, fileId } = JSON.parse(
          await client.post(
            "/api/file/startFileUpload",
            { filename: `soak-${n}.bin`, mimetype: "application/octet-stream", size: firstPart + 1_000, type: "user" },
            { headers: { ...uploaders[n % uploaders.length], ...addressOf(n) } },
          ),
        ) as { key: string; fileId: string };
        const form = new FormData();
        form.append("part", new File([new Uint8Array(1_000)], "part"));
        form.append("fileId", fileId);
        form.append("key", key);
        form.append("index", "1");
        await client.read("/api/file/addFilePart", {
          method: "POST",
          body: form,
          headers: addressOf(n),
        });
      },
    },
  ];
};
