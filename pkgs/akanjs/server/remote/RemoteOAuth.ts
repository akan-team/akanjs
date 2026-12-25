import { createHash, randomBytes } from "node:crypto";
import { McpOAuthClient } from "akanjs/common";
import { clipRemoteText, RemoteError } from "./remoteError";
import type { RemoteFetch } from "./RemoteFetch";

export interface RemoteAuthServer {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  revocationEndpoint?: string;
  /** RFC 8707: what the token is minted for, which is the MCP endpoint and not the authorization server. */
  resource: string;
  /** Whether the token endpoint takes a client secret in the form body. */
  secretPost: boolean;
  /** Whether each authorization answer names its issuer, so one without `iss` is refused. */
  sendsIss?: boolean;
}

export interface RemoteClient {
  clientId: string;
  clientSecret?: string;
}

export interface RemoteTokens {
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms; absent when the server names no lifetime. */
  expiresAt?: number;
}

interface TokenBody {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  error?: unknown;
}

// The client half of `server/oauth`: discovery from the MCP endpoint, registration, PKCE, exchange, refresh, revoke.
// Every request goes through the caller's `RemoteFetch`, since each url here was read out of a remote's document.
export class RemoteOAuth {
  static readonly resourceWellKnown = McpOAuthClient.resourceWellKnown;
  static readonly serverWellKnown = McpOAuthClient.serverWellKnown;
  static readonly openidWellKnown = McpOAuthClient.openidWellKnown;

  static pkce(): { verifier: string; challenge: string; state: string } {
    const verifier = randomBytes(32).toString("base64url");
    return {
      verifier,
      challenge: createHash("sha256").update(verifier).digest("base64url"),
      state: randomBytes(24).toString("base64url"),
    };
  }

  static async discover(fetcher: RemoteFetch, mcpUrl: string, challenge?: string | null): Promise<RemoteAuthServer> {
    const found = await McpOAuthClient.discover(
      {
        read: async (url) => {
          const answer = await fetcher.json(url);
          return answer.status === 200 ? answer.body : null;
        },
        endpoint: (value) => RemoteOAuth.#endpoint(fetcher, value),
      },
      mcpUrl,
      challenge,
    );
    if (!found.ok) {
      const host = new URL(mcpUrl).host;
      if (found.refusal === "otherResource")
        throw new RemoteError("remoteOAuth", `${host} names another resource as its own.`);
      if (found.refusal === "noPkceS256")
        throw new RemoteError("remoteOAuth", `${found.issuer} does not offer PKCE S256.`);
      throw new RemoteError("remoteOAuth", `${host} publishes no OAuth metadata.`);
    }
    const { issuer, authorizationEndpoint, tokenEndpoint, registrationEndpoint, revocationEndpoint } = found.server;
    const { resource, sendsIss } = found.server;
    return {
      issuer,
      authorizationEndpoint,
      tokenEndpoint,
      ...(registrationEndpoint ? { registrationEndpoint } : {}),
      ...(revocationEndpoint ? { revocationEndpoint } : {}),
      resource,
      secretPost: found.server.tokenAuthMethods.includes("client_secret_post"),
      ...(sendsIss ? { sendsIss } : {}),
    };
  }

  /** RFC 7591. As a confidential client where the server issues secrets: this caller is a server and can keep one. */
  static async register(
    fetcher: RemoteFetch,
    server: RemoteAuthServer,
    { redirectUri, clientName }: { redirectUri: string; clientName: string },
  ): Promise<RemoteClient> {
    if (!server.registrationEndpoint)
      throw new RemoteError("remoteOAuth", `${server.issuer} registers no clients on demand.`);
    const { status, body } = await fetcher.json(server.registrationEndpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        McpOAuthClient.registrationBody({
          clientName,
          redirectUri,
          authMethod: server.secretPost ? "client_secret_post" : "none",
        }),
      ),
    });
    const { client_id: clientId, client_secret: clientSecret } = (body ?? {}) as Record<string, unknown>;
    if (status >= 300 || typeof clientId !== "string" || !clientId)
      throw new RemoteError("remoteOAuth", `${server.issuer} refused the client registration.`, { status });
    return { clientId, ...(typeof clientSecret === "string" && clientSecret ? { clientSecret } : {}) };
  }

  static authorizeUrl(
    server: RemoteAuthServer,
    request: { clientId: string; redirectUri: string; state: string; challenge: string },
  ): string {
    return McpOAuthClient.authorizeUrl(server, request);
  }

  static async exchange(
    fetcher: RemoteFetch,
    server: Pick<RemoteAuthServer, "tokenEndpoint" | "resource">,
    grant: { code: string; verifier: string; redirectUri: string; client: RemoteClient },
  ): Promise<RemoteTokens> {
    return await RemoteOAuth.#token(fetcher, server, grant.client, {
      grant_type: "authorization_code",
      code: grant.code,
      redirect_uri: grant.redirectUri,
      code_verifier: grant.verifier,
    });
  }

  static async refresh(
    fetcher: RemoteFetch,
    server: Pick<RemoteAuthServer, "tokenEndpoint" | "resource">,
    grant: { refreshToken: string; client: RemoteClient },
  ): Promise<RemoteTokens> {
    return await RemoteOAuth.#token(fetcher, server, grant.client, {
      grant_type: "refresh_token",
      refresh_token: grant.refreshToken,
    });
  }

  /** RFC 7009. Best effort: the local copy is dropped whether or not the remote answers. */
  static async revoke(fetcher: RemoteFetch, revocationEndpoint: string, token: string, client: RemoteClient) {
    await fetcher
      .send(revocationEndpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token, ...RemoteOAuth.#credentials(client) }).toString(),
      })
      .catch(() => undefined);
  }

  static async #token(
    fetcher: RemoteFetch,
    server: Pick<RemoteAuthServer, "tokenEndpoint" | "resource">,
    client: RemoteClient,
    form: Record<string, string>,
  ): Promise<RemoteTokens> {
    const { status, body } = await fetcher.json(server.tokenEndpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        ...form,
        resource: server.resource,
        ...RemoteOAuth.#credentials(client),
      }).toString(),
    });
    const answer = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as TokenBody;
    //? RFC 6749 §5.2: a 400, a 401 or a named OAuth error refuses; a 404, a 429, a 5xx or a proxy's page is an outage.
    const refused =
      status === 400 ||
      status === 401 ||
      (status > 400 && status < 500 && status !== 429 && typeof answer.error === "string");
    if (!refused && (status >= 300 || body === null))
      throw new RemoteError("remoteUnavailable", `The token endpoint could not answer: ${status}.`, { status });
    if (refused || typeof answer.access_token !== "string" || !answer.access_token) {
      const oauthError = typeof answer.error === "string" ? clipRemoteText(answer.error) : undefined;
      throw new RemoteError("remoteOAuth", `The token request was refused: ${oauthError ?? status}.`, {
        status,
        ...(oauthError ? { oauthError } : {}),
      });
    }
    const seconds = typeof answer.expires_in === "number" && answer.expires_in > 0 ? answer.expires_in : null;
    return {
      accessToken: answer.access_token,
      ...(typeof answer.refresh_token === "string" && answer.refresh_token
        ? { refreshToken: answer.refresh_token }
        : {}),
      ...(seconds ? { expiresAt: Date.now() + seconds * 1_000 } : {}),
    };
  }

  static #credentials({ clientId, clientSecret }: RemoteClient): Record<string, string> {
    return { client_id: clientId, ...(clientSecret ? { client_secret: clientSecret } : {}) };
  }

  static #endpoint(fetcher: RemoteFetch, value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    try {
      return fetcher.parse(value).href;
    } catch {
      return undefined;
    }
  }
}
