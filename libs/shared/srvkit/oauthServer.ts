import { generateHost, type HostSource, jwtVerify } from "@libs/util/srvkit";
import { getEnv, type PromiseOrObject } from "akanjs/base";
import { parseBasePaths } from "akanjs/common";
import { OAuthAuthorize, type OAuthClientAuthMethod, OAuthMetadata } from "akanjs/server";
import { RevokedSessions } from "./revokedSessions";

export interface OAuthStaticClient {
  clientId: string;
  clientName?: string;
  redirectUris: string[];
  /** Plaintext in configuration, hashed before it is held. Omit for a public client. */
  clientSecret?: string;
  tokenEndpointAuthMethod?: OAuthClientAuthMethod;
}

export interface OAuthClientIdMetadataOptions {
  /** Off stops reading an HTTPS `client_id` as a metadata document, and the metadata stops advertising it. */
  enabled?: boolean;
  /** Resolve the document's host first and refuse one that points into a private range. On by default. */
  refusePrivateAddresses?: boolean;
}

export interface OAuthOptions {
  /** Off takes the authorization server and the MCP credential requirement away together. */
  enabled?: boolean;
  /** Public origin of this server when the derived one is wrong — a tunnel in front of a laptop, an edge that renames the host. */
  issuer?: string;
  /** The MCP endpoint's canonical URL and every token's `aud`; set it when the app moved `mcp.path` off `/mcp`.
   * Apps connected before a change stay connected: their next refresh is for the new one. */
  resource?: string;
  /** Route of the consent page, basePath included when the app has one: `/office/oauth/consent`. */
  consentPath?: string;
  /** Route an anonymous browser is sent to first, with `?redirect=` back to the consent page. */
  signinPath?: string;
  clients?: OAuthStaticClient[];
  /** RFC 7591 registration, on by default, for clients that have no metadata document. */
  dynamicRegistration?: boolean;
  /** Private-use redirect schemes accepted besides HTTPS and loopback. Cursor's desktop client registers `cursor://…`. */
  allowedRedirectSchemes?: string[];
  /** Access token lifetime, an hour by default; refresh tokens rotate for thirty days regardless. */
  accessTokenSeconds?: number;
  /** Client ID Metadata Documents — how Claude identifies itself. On, and resolved before fetched, by default. */
  clientIdMetadata?: OAuthClientIdMetadataOptions;
  /** Lets a session holding only the admin console identity grant as that admin. Off, only a user may grant. */
  allowAdminSubject?: boolean;
  extraResourcePaths?: string[];
  resolveIssuer?: (req: Request) => PromiseOrObject<string | null>;
  /** The consent page also says a grant on the primary resource acts as the person in every team they belong to. Off by default. */
  consentSpansTeams?: boolean;
}

export type ResolvedOAuthOptions = Required<Omit<OAuthOptions, "clientIdMetadata" | "resolveIssuer">> & {
  clientIdMetadata: Required<OAuthClientIdMetadataOptions>;
  resolveIssuer: ((req: Request) => PromiseOrObject<string | null>) | null;
  /** `consentPath` as the app's router names it: the sign-in page hands `?redirect=` to `router.push`, which puts the locale and basePath back in front. */
  consentRoute: string;
};

const routeOf = (path: string) => {
  const [, head = "", ...rest] = path.split("/");
  const basePaths = parseBasePaths(process.env.AKAN_PUBLIC_BASE_PATHS).map((basePath) =>
    basePath.replace(/^\/+|\/+$/g, ""),
  );
  return head && basePaths.includes(head) ? `/${rest.join("/")}` : path;
};

/**
 * The issuer is the one string an MCP client compares byte for byte: it fetches
 * `<issuer>/.well-known/oauth-authorization-server` and refuses the document unless `issuer` inside repeats the
 * URL it used. So it is fixed here from configuration and never read off a request
 * whose `Host` a proxy may have rewritten. Locally the dev host hands the child its public port.
 */
export const resolveOAuthOptions = (options: HostSource & { oauth?: OAuthOptions }): ResolvedOAuthOptions => {
  const { oauth = {} } = options;
  const derived =
    getEnv().operationMode === "local"
      ? `http://localhost:${process.env.AKAN_PUBLIC_CLIENT_PORT ?? process.env.PORT ?? "8282"}`
      : `https://${generateHost(options)}`;
  const issuer = (oauth.issuer ?? derived).replace(/\/$/, "");
  const consentPath = oauth.consentPath ?? "/oauth/consent";
  return {
    enabled: oauth.enabled ?? true,
    issuer,
    resource: oauth.resource ?? `${issuer}/mcp`,
    consentPath,
    consentRoute: routeOf(consentPath),
    signinPath: oauth.signinPath ?? "/signin",
    clients: oauth.clients ?? [],
    dynamicRegistration: oauth.dynamicRegistration ?? true,
    allowedRedirectSchemes: oauth.allowedRedirectSchemes ?? ["cursor"],
    accessTokenSeconds: oauth.accessTokenSeconds ?? 3600,
    allowAdminSubject: oauth.allowAdminSubject ?? false,
    extraResourcePaths: (oauth.extraResourcePaths ?? [])
      .map((entry) => entry.replace(/^\/+|\/+$/g, ""))
      .filter(Boolean)
      .map((entry) => `/${entry}`),
    resolveIssuer: oauth.resolveIssuer ?? null,
    consentSpansTeams: oauth.consentSpansTeams ?? false,
    clientIdMetadata: {
      enabled: oauth.clientIdMetadata?.enabled ?? true,
      refusePrivateAddresses: oauth.clientIdMetadata?.refusePrivateAddresses ?? true,
    },
  };
};

export const resolveOAuthIssuer = async (option: ResolvedOAuthOptions, req?: Request): Promise<string> => {
  const resolved = req && option.resolveIssuer ? await option.resolveIssuer(req) : null;
  return (resolved || option.issuer).replace(/\/$/, "");
};

export const issuerForOAuthResource = (option: ResolvedOAuthOptions, resource: string): string => {
  if (!option.resolveIssuer || OAuthAuthorize.sameResource(resource, option.resource)) return option.issuer;
  try {
    return new URL(resource).origin;
  } catch {
    return option.issuer;
  }
};

export const isSameOAuthIssuer = async (
  option: ResolvedOAuthOptions,
  req: Request,
  resource: string,
): Promise<boolean> => {
  if (!option.resolveIssuer) return true;
  return (await resolveOAuthIssuer(option, req)) === issuerForOAuthResource(option, resource);
};

export const buildOAuthMetadataResponse = async (option: ResolvedOAuthOptions, req?: Request): Promise<Response> => {
  const issuer = await resolveOAuthIssuer(option, req);
  return OAuthMetadata.response({
    issuer,
    authorizationEndpoint: `${issuer}/oauth/authorize`,
    tokenEndpoint: `${issuer}/oauth/token`,
    registrationEndpoint: option.dynamicRegistration ? `${issuer}/oauth/register` : undefined,
    revocationEndpoint: `${issuer}/oauth/revoke`,
    clientIdMetadataDocumentSupported: option.clientIdMetadata.enabled,
  });
};

export const oauthDisabledResponse = () =>
  Response.json({ error: "not_found", error_description: "OAuth is disabled on this server." }, { status: 404 });

export const oauthRedirectResponse = (location: string) =>
  new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });

export const oauthErrorReason = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const resolveOAuthResource = (
  option: ResolvedOAuthOptions,
  issuer: string,
  requested?: string | null,
): string => {
  const primary = issuer === option.issuer ? option.resource : `${issuer}/mcp`;
  const allowed = [primary, ...option.extraResourcePaths.map((extra) => `${issuer}${extra}`)];
  if (!requested) return primary;
  return allowed.find((candidate) => OAuthAuthorize.sameResource(requested, candidate)) ?? primary;
};

export const oauthResourceResolver = (option: ResolvedOAuthOptions) => {
  const { resolveIssuer } = option;
  if (!resolveIssuer) return undefined;
  return async (req: Request) => {
    const issuer = (await resolveIssuer(req))?.replace(/\/$/, "");
    return issuer ? { resource: resolveOAuthResource(option, issuer), authorizationServers: [issuer] } : null;
  };
};

/**
 * What the MCP resource server runs on every bearer token: this app's own signature, app and environment, and the
 * `access` token type — the same three checks `AccountMiddleware` makes before it trusts a caller — plus whether
 * the grant it belongs to has been revoked since it was minted.
 */
export const verifyAkanAccessToken = async (token: string, jwtSecret: string) => {
  try {
    const claims = await jwtVerify(token, jwtSecret);
    const { appName, environment } = getEnv();
    if (claims.appName !== appName || claims.environment !== environment || claims.tokenType !== "access") return null;
    if (typeof claims.sid === "string" && (await RevokedSessions.has(claims.sid, { failClosed: !!claims.me })))
      return null;
    return claims;
  } catch {
    return null;
  }
};
