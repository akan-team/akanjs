export interface McpOAuthMetadata {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  revocationEndpoint?: string;
  /** RFC 8707: what the token is minted for, which is the MCP endpoint and not the authorization server. */
  resource: string;
  /** Scopes the resource asked for in its own metadata, which are the ones to request. */
  resourceScopes: string[];
  scopesSupported: string[];
  tokenAuthMethods: string[];
  /** RFC 9207: it names itself as `iss` in every authorization answer, so one without it is refused. */
  sendsIss?: boolean;
}

export type McpOAuthRefusal = "otherResource" | "noPkceS256" | "noMetadata";

export type McpOAuthDiscovery =
  | { ok: true; server: McpOAuthMetadata }
  | { ok: false; refusal: McpOAuthRefusal; issuer?: string };

export interface McpOAuthReader {
  read: (url: string) => Promise<unknown>;
  endpoint: (value: string) => string | undefined;
}

export interface McpOAuthRegistration {
  clientName: string;
  redirectUri: string;
  authMethod: "none" | "client_secret_post";
  applicationType?: "native" | "web";
}

export interface McpOAuthAuthorization {
  clientId: string;
  redirectUri: string;
  state: string;
  challenge: string;
  scope?: string;
}

export class McpOAuthClient {
  static readonly resourceWellKnown = "/.well-known/oauth-protected-resource";
  static readonly serverWellKnown = "/.well-known/oauth-authorization-server";
  static readonly openidWellKnown = "/.well-known/openid-configuration";

  /** A resource with no metadata falls back to its own origin as issuer: many servers skip the discovery half. */
  static async discover(reader: McpOAuthReader, mcpUrl: string, challenge?: string | null): Promise<McpOAuthDiscovery> {
    const resourceDoc = await McpOAuthClient.#first(reader, McpOAuthClient.resourceUrls(mcpUrl, challenge));
    const resource = typeof resourceDoc?.resource === "string" ? resourceDoc.resource : mcpUrl;
    //? RFC 9728 §3.3: a document naming another resource is not used, so the token is never minted for one elsewhere.
    if (!McpOAuthClient.#covers(resource, mcpUrl)) return { ok: false, refusal: "otherResource" };
    const issuers = McpOAuthClient.#strings(resourceDoc?.authorization_servers);
    for (const issuer of issuers.length ? issuers : [new URL(mcpUrl).origin]) {
      //? RFC 8414 §3.3: the issuer a document names must be the one asked about, or the document is not used.
      const doc = await McpOAuthClient.#first(reader, McpOAuthClient.serverUrls(issuer), (found) =>
        McpOAuthClient.#sameIssuer(found.issuer, issuer),
      );
      if (!doc) continue;
      const methods = McpOAuthClient.#strings(doc.code_challenge_methods_supported);
      //? Refused rather than downgraded (OAuth 2.1): a document without S256 is too old, or rewritten on the way.
      if (methods.length && !methods.includes("S256")) return { ok: false, refusal: "noPkceS256", issuer };
      const authorizationEndpoint = McpOAuthClient.#endpoint(reader, doc.authorization_endpoint);
      const tokenEndpoint = McpOAuthClient.#endpoint(reader, doc.token_endpoint);
      if (!authorizationEndpoint || !tokenEndpoint) continue;
      const registrationEndpoint = McpOAuthClient.#endpoint(reader, doc.registration_endpoint);
      const revocationEndpoint = McpOAuthClient.#endpoint(reader, doc.revocation_endpoint);
      return {
        ok: true,
        server: {
          issuer: typeof doc.issuer === "string" ? doc.issuer : issuer,
          authorizationEndpoint,
          tokenEndpoint,
          ...(registrationEndpoint ? { registrationEndpoint } : {}),
          ...(revocationEndpoint ? { revocationEndpoint } : {}),
          resource,
          resourceScopes: McpOAuthClient.#strings(resourceDoc?.scopes_supported),
          scopesSupported: McpOAuthClient.#strings(doc.scopes_supported),
          tokenAuthMethods: McpOAuthClient.#strings(doc.token_endpoint_auth_methods_supported),
          ...(doc.authorization_response_iss_parameter_supported === true ? { sendsIss: true } : {}),
        },
      };
    }
    return { ok: false, refusal: "noMetadata" };
  }

  /** The challenge's `resource_metadata` wins over derived urls: only the server knows which spelling it published. */
  static resourceUrls(mcpUrl: string, challenge?: string | null): string[] {
    const named = challenge ? /resource_metadata="([^"]+)"/.exec(challenge)?.[1] : undefined;
    const url = new URL(mcpUrl);
    const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
    //? Security: a challenge is the remote's own text, so a metadata url on another origin is not fetched.
    const derived = [
      new URL(`${McpOAuthClient.resourceWellKnown}${path}`, url.origin).href,
      new URL(McpOAuthClient.resourceWellKnown, url.origin).href,
    ];
    return named && URL.parse(named)?.origin === url.origin ? [named, ...derived] : derived;
  }

  /** RFC 8414 §3.1 inserts the issuer's path after the suffix; OpenID appends it. Both are tried. */
  static serverUrls(issuer: string): string[] {
    const url = URL.parse(issuer);
    if (!url) return [];
    const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
    return [
      new URL(`${McpOAuthClient.serverWellKnown}${path}`, url.origin).href,
      new URL(`${path}${McpOAuthClient.openidWellKnown}`, url.origin).href,
      new URL(McpOAuthClient.serverWellKnown, url.origin).href,
    ];
  }

  /** RFC 9207 §2.4: whether an authorization answer came from the server that was asked, by its `iss`. */
  static isAnswerOf(server: Pick<McpOAuthMetadata, "issuer" | "sendsIss">, iss: string | null | undefined): boolean {
    return iss ? iss === server.issuer : !server.sendsIss;
  }

  /** RFC 7591. */
  static registrationBody(registration: McpOAuthRegistration): Record<string, unknown> {
    return {
      client_name: registration.clientName,
      redirect_uris: [registration.redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: registration.authMethod,
      ...(registration.applicationType ? { application_type: registration.applicationType } : {}),
    };
  }

  static authorizeUrl(
    server: Pick<McpOAuthMetadata, "authorizationEndpoint" | "resource">,
    request: McpOAuthAuthorization,
  ): string {
    const url = new URL(server.authorizationEndpoint);
    for (const [key, value] of Object.entries({
      response_type: "code",
      client_id: request.clientId,
      redirect_uri: request.redirectUri,
      code_challenge: request.challenge,
      code_challenge_method: "S256",
      state: request.state,
      resource: server.resource,
      ...(request.scope ? { scope: request.scope } : {}),
    }))
      url.searchParams.set(key, value);
    return url.href;
  }

  static async pkce(): Promise<{ verifier: string; challenge: string; state: string }> {
    const verifier = McpOAuthClient.#base64url(crypto.getRandomValues(new Uint8Array(32)));
    return {
      verifier,
      challenge: await McpOAuthClient.challengeOf(verifier),
      state: McpOAuthClient.#base64url(crypto.getRandomValues(new Uint8Array(24))),
    };
  }

  static async challengeOf(verifier: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    return McpOAuthClient.#base64url(new Uint8Array(digest));
  }

  static #base64url(bytes: Uint8Array): string {
    return btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  }

  static #endpoint(reader: McpOAuthReader, value: unknown): string | undefined {
    return typeof value === "string" ? reader.endpoint(value) : undefined;
  }

  static async #first(
    reader: McpOAuthReader,
    urls: string[],
    accept: (doc: Record<string, unknown>) => boolean = () => true,
  ): Promise<Record<string, unknown> | undefined> {
    for (const url of [...new Set(urls)]) {
      const body = await reader.read(url).catch(() => null);
      if (body && typeof body === "object" && !Array.isArray(body) && accept(body as Record<string, unknown>))
        return body as Record<string, unknown>;
    }
    return undefined;
  }

  //? Compared as parsed urls: a bare origin and the same origin with a slash are one issuer, a path and its slash are not.
  static #sameIssuer(named: unknown, asked: string): boolean {
    if (typeof named !== "string") return false;
    const parsed = URL.parse(named);
    return named === asked || (!!parsed && parsed.href === URL.parse(asked)?.href);
  }

  //? Many servers name their origin or a parent path as the resource while serving MCP below it.
  static #covers(resource: string, mcpUrl: string): boolean {
    const named = URL.parse(resource);
    const mcp = new URL(mcpUrl);
    if (!named || named.origin !== mcp.origin) return false;
    const base = named.pathname.replace(/\/$/, "");
    return !base || mcp.pathname === base || mcp.pathname.startsWith(`${base}/`);
  }

  static #strings(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
  }
}
