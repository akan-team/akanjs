import { createHash } from "node:crypto";
import { AkanError, type PromiseOrObject } from "akanjs/base";
import { addressBlockOf, bearerTokenOf, decodeJwtPayload, Logger } from "akanjs/common";
import { SignalContext } from "../../signal/signalContext";
import type { HttpRoutes } from "../routeTypes";
import { McpAuthSite } from "./McpAuthSite";

export interface McpAuthResource {
  /** The MCP endpoint as clients of this host spell it, and its tokens' `aud`: `https://acme.example.com/mcp`. */
  resource: string;
  /** The fixed `authorizationServers` when left out or empty. */
  authorizationServers?: string[];
}

export interface McpAuthOption {
  /** Naming any makes a credential mandatory: an MCP client starts its OAuth flow only on a 401. */
  authorizationServers?: string[];
  /** Declaring any turns `insufficient_scope` enforcement on. */
  scopes?: string[];
  /** Overrides the resource identifier when the public URL differs from what the request reports. */
  resource?: string;
  /**
   * For a server answering many hosts: the resource and authorization servers of the host this request names, or `null`
   * for the fixed ones. A host it names passes the DNS-rebinding check, so name only one the app serves. It runs once
   * per request, before any credential is read; a throw answers 503. Tokens for the fixed `resource` still pass.
   */
  resolve?: (req: Request) => PromiseOrObject<McpAuthResource | null>;
  /** Claims, or `null` to refuse. Unset: claims are read unverified, so a forged token degrades to anonymous. */
  verify?: (token: string) => PromiseOrObject<Record<string, unknown> | null>;
}

export interface McpAuthProps extends McpAuthOption {
  path: string;
  shelf?: { name: string; root: McpAuth };
}

interface McpAuthFailure {
  status: 401 | 403;
  error: "invalid_token" | "insufficient_scope";
  description: string;
}

// The OAuth 2.1 protected-resource half of MCP auth (RFC 9728); the authorization server lives elsewhere.
export class McpAuth {
  static readonly wellKnownPath = "/.well-known/oauth-protected-resource";
  static readonly logger = new Logger("McpAuth");

  readonly #props: McpAuthProps;
  readonly #sites = new WeakMap<Request, Promise<McpAuthSite>>();

  constructor(props: McpAuthProps) {
    this.#props = props;
  }

  static shelfResource(resource: string, name: string) {
    return `${resource.replace(/\/+$/, "")}/${name}`;
  }

  // RFC 9728 inserts the resource path into the well-known URL; clients try that form first, then the bare one.
  createRoutes(): HttpRoutes {
    const handler = { GET: (req: Request) => this.serve(req, () => this.#metadata(req)) };
    return {
      ...(this.#props.shelf ? {} : { [McpAuth.wellKnownPath]: handler }),
      [`${McpAuth.wellKnownPath}${this.#props.path}`]: handler,
    };
  }

  // Never the fixed resource in a failed resolver's place: a client caches that metadata for an hour, and would log in
  // for another host's resource.
  async serve(req: Request, answer: () => PromiseOrObject<Response>): Promise<Response> {
    try {
      await this.at(req);
    } catch (error) {
      McpAuth.logger.error(
        `MCP auth.resolve failed: ${error instanceof Error ? (error.stack ?? error.message) : error}`,
      );
      return new Response("Service Unavailable", { status: 503, headers: { "cache-control": "no-store" } });
    }
    return await answer();
  }

  at(req: Request): Promise<McpAuthSite> {
    const known = this.#sites.get(req);
    if (known) return known;
    const site = this.#siteOf(req);
    this.#sites.set(req, site);
    return site;
  }

  async #siteOf(req: Request): Promise<McpAuthSite> {
    const { path, resource: pinned, authorizationServers, shelf } = this.#props;
    const root = shelf ? await shelf.root.at(req) : null;
    const named = shelf
      ? root?.named && { ...root.named, resource: McpAuth.shelfResource(root.named.resource, shelf.name) }
      : await this.#resolve(req);
    return new McpAuthSite({ req, path, pinned, authorizationServers, root, named: named ?? null });
  }

  async #resolve(req: Request): Promise<McpAuthResource | null> {
    const named = (await this.#props.resolve?.(req)) ?? null;
    // Security: its origin is what `Origin` is compared with, so one that cannot be read must not fall back to the
    // host the request claims.
    if (named && !/^https?:$/.test(URL.parse(named.resource)?.protocol ?? ""))
      throw new AkanError("invalidConfig", `MCP auth.resolve named "${named.resource}", which is not an http(s) URL.`);
    return named;
  }

  // No credential, no `error` code: RFC 6750 §3.1 reserves it for a presented credential found wanting.
  async unauthorized(req: Request, failure?: McpAuthFailure): Promise<Response> {
    const status = failure?.status ?? 401;
    const description = failure?.description ?? "Authentication is required to use this MCP server.";
    return Response.json(
      { ...(failure ? { error: failure.error } : {}), error_description: description },
      { status, headers: { "WWW-Authenticate": this.#challenge(await this.at(req), failure) } },
    );
  }

  // Without `verify` the claims are read unverified — sound only because every branch here can deny and none grant;
  // it turns an expired or foreign token into a challenge instead of an anonymous caller.
  async reject(req: Request): Promise<Response | null> {
    const token = McpAuth.#bearer(req);
    if (!token) return null;
    const claims = this.#props.verify ? await this.#verified(token) : McpAuth.#claims(token);
    if (!claims) {
      if (!this.#props.verify) return null;
      return await this.unauthorized(req, {
        status: 401,
        error: "invalid_token",
        description: "The access token could not be verified.",
      });
    }
    const failure = this.#failureOf(claims, await this.at(req));
    return failure ? await this.unauthorized(req, failure) : null;
  }

  async challengeAnonymous(req: Request): Promise<Response | null> {
    if (McpAuth.#bearer(req) || !(await this.at(req)).authorizationServers.length) return null;
    return await this.unauthorized(req);
  }

  // A verifier that throws has said no: the token is refused, never let through as an anonymous caller.
  async #verified(token: string): Promise<Record<string, unknown> | null> {
    try {
      return (await this.#props.verify?.(token)) ?? null;
    } catch {
      return null;
    }
  }

  #failureOf(claims: Record<string, unknown>, site: McpAuthSite): McpAuthFailure | null {
    const { exp, aud } = claims;
    if (typeof exp === "number" && exp * 1000 <= Date.now())
      return { status: 401, error: "invalid_token", description: "The access token has expired." };
    const audience = (Array.isArray(aud) ? aud : typeof aud === "string" ? [aud] : []).filter(
      (value): value is string => typeof value === "string",
    );
    // Own tokens bind app and environment, not a resource URI, so no `aud` passes — until an authorization server is
    // named: its tokens for other resources could then arrive audience-less (RFC 8707 confused deputy).
    if (site.authorizationServers.length && !audience.length)
      return { status: 401, error: "invalid_token", description: "The access token names no resource." };
    if (audience.length && !(site.answers && site.audiences.some((resource) => audience.includes(resource))))
      return { status: 401, error: "invalid_token", description: "The access token was issued for another resource." };
    const missing = this.#missingScopes(claims);
    // Every missing scope at once — a client that has to discover them one 403 at a time re-authorizes N times.
    if (missing.length)
      return { status: 403, error: "insufficient_scope", description: `Missing required scope: ${missing.join(" ")}.` };
    return null;
  }

  // Only when `scopes` is configured: this server's own tokens carry no scope claim at all.
  #missingScopes(claims: Record<string, unknown>) {
    const required = this.#props.scopes ?? [];
    if (!required.length) return [];
    const raw = claims.scope ?? claims.scp;
    const granted = new Set(Array.isArray(raw) ? raw.map(String) : String(raw ?? "").split(/\s+/));
    return required.filter((scope) => !granted.has(scope));
  }

  async #metadata(req: Request) {
    const { scopes, resolve } = this.#props;
    const { resource, authorizationServers } = await this.at(req);
    return Response.json(
      {
        resource,
        ...(authorizationServers.length ? { authorization_servers: authorizationServers } : {}),
        bearer_methods_supported: ["header"],
        ...(scopes?.length ? { scopes_supported: scopes } : {}),
      },
      {
        // Public metadata a browser-hosted client has to read cross-origin before it holds any credential.
        headers: {
          "access-control-allow-origin": "*",
          "cache-control": "public, max-age=3600",
          ...(resolve ? { vary: "host, x-forwarded-host, x-forwarded-proto" } : {}),
        },
      },
    );
  }

  #challenge(site: McpAuthSite, failure?: McpAuthFailure) {
    const scopes = this.#props.scopes ?? [];
    return [
      "Bearer",
      [
        `resource_metadata="${site.urlOf(McpAuth.wellKnownPath + this.#props.path)}"`,
        ...(failure ? [`error="${failure.error}"`, `error_description="${failure.description}"`] : []),
        ...(scopes.length ? [`scope="${scopes.join(" ")}"`] : []),
      ].join(", "),
    ].join(" ");
  }

  // Read unverified on purpose: this runs after `reject`, so the token already passed `verify`.
  callerKey(req: Request): string {
    const token = McpAuth.#bearer(req);
    // Security: only a trusted proxy's header or a verified token names a budget, or any caller could pick a fresh one.
    if (!token || !this.#props.verify) return `ip:${addressBlockOf(SignalContext.clientIpOf(req) ?? "anonymous")}`;
    const claims = McpAuth.#claims(token);
    const id = [claims?.sid, claims?.jti, claims?.sub].find((value) => typeof value === "string" && value);
    return typeof id === "string" ? `token:${id}` : `token:${createHash("sha256").update(token).digest("base64url")}`;
  }

  // The account layer (`resolveJwt`) reads the header with the same parse: a token it accepts but this one missed
  // would skip the expiry, audience and scope checks.
  static #bearer(req: Request): string | null {
    return bearerTokenOf(req.headers.get("authorization"));
  }

  static #claims(token: string): Record<string, unknown> | null {
    // Opaque tokens carry nothing to read; judging them on shape would lock out deployments without JWTs.
    if (token.split(".").length !== 3) return null;
    try {
      const claims = decodeJwtPayload(token);
      return claims && typeof claims === "object" ? (claims as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
}
