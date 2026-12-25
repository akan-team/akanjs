import { isFinalRefreshError, type Me, type Self } from "@libs/shared/common";
import {
  type AuthTokenMeta,
  buildOAuthMetadataResponse,
  getRefreshSession,
  isSameOAuthIssuer,
  issuerForOAuthResource,
  listRefreshSessions,
  type OauthAccessClaims,
  oauthClientRecordOf,
  type OauthCodeGrantParams,
  oauthDisabledResponse,
  oauthDynamicClientPrefix,
  oauthErrorReason,
  type OauthLineage,
  oauthLineageOfAccessClaims,
  oauthRedirectResponse,
  type OauthRefreshParams,
  oauthStaticClientRecord,
  type OauthSubject,
  oauthSubjectOf,
  refreshRotationGraceMs,
  type RefreshSession,
  type ResolvedOAuthOptions,
  resolveOAuthIssuer,
  resolveOAuthResource,
  RevokedSessions,
  revokeRefreshSessionBySid,
  rotateRefreshSession,
  type SerAccount,
  SigninClient,
  type SigninDevice,
} from "@libs/shared/srvkit";
import { createOpaqueToken, hashToken } from "@libs/util/srvkit";
import { dayjs, Int } from "akanjs/base";
import { addressBlockOf } from "akanjs/common";
import { NoDocumentError } from "akanjs/document";
import {
  OAuthAuthorize,
  OAuthClientIdMetadata,
  type OAuthClientIdMetadataRead,
  type OAuthClientRecord,
  OAuthErrors,
  OAuthPkce,
  OAuthRedirect,
  OAuthRegistration,
  OAuthRevocation,
  OAuthToken,
} from "akanjs/server";
import { RateLimit, serve } from "akanjs/service";
import { SignalContext } from "akanjs/signal";

import * as cnst from "../cnst";
import { Err } from "../dict";
import type * as srv from "../srv";

type OauthIdentity = { self: Self } | { me: Me };

export class OauthService extends serve("oauth" as const, ({ use, service, plug, memory }) => ({
  securityService: service<srv.util.SecurityService>(),
  userService: service<srv.UserService>(),
  adminService: service<srv.AdminService>(),
  oauthOption: use<ResolvedOAuthOptions>(),
  rateLimit: plug(RateLimit),
  clients: memory(Map, { of: cnst.OauthClient }),
  documentCopies: memory(Map, { of: cnst.OauthClient }),
  documentFailures: memory(Map, { of: Boolean }),
  requests: memory(Map, { of: cnst.OauthRequest }),
  grants: memory(Map, { of: cnst.OauthGrant }),
  registrations: memory(Map, { of: Int }),
  revokedSessions: memory(Map, { of: Int }),
  implicitRedirects: memory(Map, { of: Boolean }),
})) {
  readonly codeSeconds = 60;
  readonly requestMinutes = 10;
  readonly clientDays = 90;
  //? A document that could not be read is asked for again after this, so an outage costs its host two requests a minute.
  readonly documentRetrySeconds = 30;
  readonly registrationsPerHour = 20;
  readonly unheldPerMinute = 120;
  readonly triesPerHeldToken = 10;
  readonly #documentReads = new Map<string, Promise<OAuthClientIdMetadataRead>>();

  override onInit() {
    RevokedSessions.use(
      async (sessionId) => !!(await this.revokedSessions.get(sessionId)),
      // The entry holds its own expiry, so a later, shorter mark cannot cut a longer denial short.
      async (sessionId, until) => {
        if (((await this.revokedSessions.get(sessionId)) ?? 0) >= until.valueOf()) return;
        await this.revokedSessions.set(sessionId, until.valueOf(), { expireAt: until });
      },
    );
  }

  async metadata(req?: Request): Promise<Response> {
    if (!this.oauthOption.enabled) return oauthDisabledResponse();
    return await buildOAuthMetadataResponse(this.oauthOption, req);
  }

  async register(body: unknown, ip: string | null): Promise<Response> {
    if (!this.oauthOption.enabled || !this.oauthOption.dynamicRegistration) return oauthDisabledResponse();
    const address = ip ?? "unknown";
    const count = await this.registrations.incr(addressBlockOf(address), 1, { expireAt: dayjs().add(1, "hour") });
    // Callers whose address could not be resolved share one bucket, so it is wider: a deployment whose proxy
    // headers are misconfigured should degrade to a looser limit, not lock every client out at once.
    const limit = ip ? this.registrationsPerHour : this.registrationsPerHour * 5;
    if (count > limit)
      return Response.json(
        { error: "invalid_client_metadata", error_description: "Too many registrations from this address." },
        { status: 429, headers: OAuthErrors.noStore },
      );
    const parsed = OAuthRegistration.parse(body, { allowedSchemes: this.oauthOption.allowedRedirectSchemes });
    if (!parsed.ok) return parsed.response;
    const clientSecret = parsed.client.tokenEndpointAuthMethod === "none" ? undefined : createOpaqueToken(32);
    const client = OauthService.constant({
      ...parsed.client,
      clientId: `${oauthDynamicClientPrefix}${createOpaqueToken(24)}`,
      clientSecretHash: clientSecret ? hashToken(clientSecret) : undefined,
      source: "dynamic",
    });
    await this.clients.set(client.clientId, client, { expireAt: dayjs().add(this.clientDays, "day") });
    this.logger.info(
      `OAuth client registered from ${address}: ${client.clientName || client.clientId} → ${client.redirectUris.join(", ")}`,
    );
    return OAuthRegistration.response(oauthClientRecordOf(client), { clientSecret });
  }

  /**
   * `unreachable`: a metadata document that cannot be read just now, which is no reason to call its client unknown.
   * `allowCopy` answers with the copy kept from an earlier read instead: for a grant that exists, never for a new one,
   * as a copy may still name a redirect URI its client has since given up.
   */
  async resolveClient(
    clientId: string,
    { allowCopy = false }: { allowCopy?: boolean } = {},
  ): Promise<OAuthClientRecord | "unreachable" | null> {
    const configured = this.oauthOption.clients.find((client) => client.clientId === clientId);
    if (configured) return oauthStaticClientRecord(configured);
    const known = await this.clients.get(clientId);
    if (known) return oauthClientRecordOf(known);
    if (!this.oauthOption.clientIdMetadata.enabled || !OAuthClientIdMetadata.isDocumentUrl(clientId)) return null;
    const read = await this.readDocument(clientId);
    if (read.ok) return read.client;
    if (read.reason === "refused") return null;
    const copy = allowCopy ? await this.documentCopies.get(clientId) : null;
    return copy ? oauthClientRecordOf(copy) : "unreachable";
  }

  async authorize(req: Request, account: SerAccount | null): Promise<Response> {
    if (!this.oauthOption.enabled) return oauthDisabledResponse();
    const { consentPath, consentRoute, signinPath } = this.oauthOption;
    const url = new URL(req.url);
    const issuer = await resolveOAuthIssuer(this.oauthOption, req);
    const resource = resolveOAuthResource(this.oauthOption, issuer, url.searchParams.get("resource"));
    const clientId = url.searchParams.get("client_id");
    const client = clientId ? await this.resolveClient(clientId) : null;
    if (client === "unreachable")
      return OAuthErrors.page(
        503,
        "Try again in a minute",
        "This server could not read the description of the application you are connecting.",
      );
    const parsed = OAuthAuthorize.parse(url, { client, issuer, resource });
    if (!parsed.ok) return parsed.response;
    const { params } = parsed;
    const redirect = OAuthRedirect.parse(params.redirectUri);
    const subject = oauthSubjectOf(account, { allowAdmin: this.oauthOption.allowAdminSubject });
    const request = new cnst.OauthRequest({
      requestId: createOpaqueToken(32),
      clientId: params.clientId,
      clientName: client?.clientName ?? "",
      redirectUri: params.redirectUri,
      redirectHost: OAuthRedirect.hostOf(params.redirectUri),
      isLoopbackRedirect: !!redirect && OAuthRedirect.isLoopback(redirect),
      codeChallenge: params.codeChallenge,
      state: params.state ?? "",
      resource: params.resource,
      spansTeams:
        this.oauthOption.consentSpansTeams &&
        OAuthAuthorize.sameResource(params.resource, resolveOAuthResource(this.oauthOption, issuer)),
      scope: params.scope ?? "",
      subjectType: subject?.type ?? "user",
      subjectId: subject?.id ?? "",
      status: "pending",
    });
    await this.requests.set(request.requestId, request, { expireAt: this.requestExpiry(request) });
    if (!url.searchParams.has("redirect_uri"))
      await this.implicitRedirects.set(request.requestId, true, {
        expireAt: this.requestExpiry(request).add(this.codeSeconds, "second"),
      });
    const query = `?request=${request.requestId}`;
    return oauthRedirectResponse(
      subject ? `${consentPath}${query}` : `${signinPath}?redirect=${encodeURIComponent(`${consentRoute}${query}`)}`,
    );
  }

  async viewRequest(requestId: string, account: SerAccount | null): Promise<cnst.OauthRequest> {
    const request = await this.requests.get(requestId);
    if (request?.status !== "pending") throw new Err("oauth.error.requestNotFound");
    const subject = oauthSubjectOf(account);
    if (!subject) throw new Err("oauth.error.notSignedIn", undefined, { statusCode: 401 });
    this.assertSubjectAllowed(subject);
    if (!request.subjectId) {
      request.subjectType = subject.type;
      request.subjectId = subject.id;
      await this.requests.set(requestId, request, { expireAt: this.requestExpiry(request) });
    } else if (request.subjectId !== subject.id || request.subjectType !== subject.type)
      throw new Err("oauth.error.requestBoundToAnotherAccount", undefined, { statusCode: 403 });
    return request;
  }

  async decide(
    requestId: string,
    account: SerAccount | null,
    approved: boolean,
    userAgent?: string,
  ): Promise<Response> {
    const request = await this.viewRequest(requestId, account);
    if (!request.subjectId) throw new Err("oauth.error.requestNotFound");
    // Taken before the code exists, so of two decisions racing on one request only one finds it to decide, and the
    // decided request written back turns every later one away.
    if (!(await this.requests.getDel(requestId))) throw new Err("oauth.error.requestNotFound");
    request.status = approved ? "approved" : "denied";
    await this.requests.set(requestId, request, { expireAt: this.requestExpiry(request) });
    const issuer = issuerForOAuthResource(this.oauthOption, request.resource);
    if (!approved)
      return OAuthErrors.redirect(request.redirectUri, {
        error: "access_denied",
        description: "The user denied the request.",
        state: request.state || undefined,
        iss: issuer,
      });
    const code = createOpaqueToken(32);
    const grant = new cnst.OauthGrant({
      codeHash: hashToken(code),
      requestId,
      clientId: request.clientId,
      redirectUri: request.redirectUri,
      codeChallenge: request.codeChallenge,
      resource: request.resource,
      subjectType: request.subjectType,
      subjectId: request.subjectId,
      userAgent: userAgent ?? "",
      expiresAt: dayjs().add(this.codeSeconds, "second"),
    });
    await this.grants.set(grant.codeHash, grant, { expireAt: grant.expiresAt });
    return OAuthErrors.redirectWithCode(request.redirectUri, {
      code,
      state: request.state || undefined,
      iss: issuer,
    });
  }

  async exchange(req: Request, ip: string | null = SignalContext.clientIpOf(req)): Promise<Response> {
    if (!this.oauthOption.enabled) return oauthDisabledResponse();
    const parsed = await OAuthToken.parse(req);
    if (!parsed.ok) return parsed.response;
    const { params } = parsed;
    const presented = params.grantType === "authorization_code" ? params.code : params.refreshToken;
    const held =
      params.grantType === "authorization_code"
        ? await this.grants.get(hashToken(presented))
        : await this.refreshSessionOf(presented);
    const refusal = await this.refuseGuess(presented, held?.clientId, params.client.clientId, ip);
    if (refusal) return refusal;
    this.logger.debug(`OAuth token request grant_type=${params.grantType} client_id=${params.client.clientId ?? "-"}`);
    if (!params.client.clientId)
      return OAuthErrors.token("invalid_client", "The request names no client_id.", params.client);
    const client = await this.resolveClient(params.client.clientId, { allowCopy: true });
    if (client === "unreachable") return OauthService.unavailable(this.documentRetrySeconds);
    // 401 `invalid_client` is also the signal claude.ai reads to re-register a client this server has forgotten.
    if (!client || !OAuthToken.authenticate(client, params.client, hashToken))
      return OAuthErrors.token("invalid_client", "Unknown client or wrong client credential.", params.client);
    try {
      const answer =
        params.grantType === "authorization_code"
          ? await this.exchangeCode(client, params, req)
          : await this.refresh(client, params, req, ip);
      if (answer.ok) await this.keepClient(client);
      return answer;
    } catch (error) {
      this.logger.error(`OAuth token request of client ${client.clientId} not answered: ${oauthErrorReason(error)}`);
      return OauthService.unavailable();
    }
  }

  /**
   * RFC 7009. The client that holds a token may hand it back; the answer is the same empty 200 whether the token was
   * live, already gone, never ours, or another client's — the endpoint must not double as a token oracle. A refresh
   * token or an access token both name one grant, and revoking the grant is what "revoke" means here: the refresh
   * lineage is closed and the lineage id is denylisted for as long as an access token minted from it can still be valid.
   */
  async revoke(req: Request, ip: string | null = SignalContext.clientIpOf(req)): Promise<Response> {
    if (!this.oauthOption.enabled) return oauthDisabledResponse();
    const parsed = await OAuthRevocation.parse(req);
    if (!parsed.ok) return parsed.response;
    const { params } = parsed;
    const lineage = await this.lineageOf(params.token);
    const refusal = await this.refuseGuess(params.token, lineage?.clientId, params.client.clientId, ip);
    if (refusal) return refusal;
    if (!params.client.clientId)
      return OAuthErrors.token("invalid_client", "The request names no client_id.", params.client);
    const client = await this.resolveClient(params.client.clientId, { allowCopy: true });
    if (client === "unreachable") return OauthService.unavailable(this.documentRetrySeconds);
    if (!client || !OAuthToken.authenticate(client, params.client, hashToken))
      return OAuthErrors.token("invalid_client", "Unknown client or wrong client credential.", params.client);
    if (lineage && lineage.clientId === client.clientId) {
      await this.revokeLineage(lineage);
      this.logger.info(`OAuth client ${client.clientId} revoked its grant for ${lineage.subject}:${lineage.subjectId}`);
    }
    return OAuthRevocation.success();
  }

  /** The account's live grants, one per lineage, for a connected-apps list. Browser sessions are not among them. */
  async listConnections(account: SerAccount | null): Promise<cnst.OauthConnection[]> {
    const subject = oauthSubjectOf(account);
    if (!subject) throw new Err("oauth.error.notSignedIn", undefined, { statusCode: 401 });
    const currentSid = (account as SerAccount<AuthTokenMeta> | null)?.sid;
    const heads = new Map<string, RefreshSession>();
    for (const session of await listRefreshSessions(this.cacheOf(subject.type), subject.type, subject.id)) {
      if (!session.clientId) continue;
      const known = heads.get(session.id);
      if (!known || dayjs(known.expiresAt).isBefore(dayjs(session.expiresAt))) heads.set(session.id, session);
    }
    return await Promise.all(
      [...heads.values()].map(
        async (session) =>
          new cnst.OauthConnection({
            sessionId: session.id,
            clientId: session.clientId ?? "",
            clientName: await this.clientNameOf(session.clientId ?? ""),
            userAgent: session.userAgent ?? "",
            createdAt: session.createdAt
              ? dayjs(session.createdAt)
              : dayjs(session.expiresAt).subtract(this.securityService.refreshTokenDays, "day"),
            expiresAt: dayjs(session.expiresAt),
            isCurrent: session.id === currentSid,
          }),
      ),
    );
  }

  /** The account's owner disconnecting one application. `false` when the id names no live grant of theirs. */
  async revokeConnection(sessionId: string, account: SerAccount | null): Promise<boolean> {
    const subject = oauthSubjectOf(account);
    if (!subject) throw new Err("oauth.error.notSignedIn", undefined, { statusCode: 401 });
    const sessions = await listRefreshSessions(this.cacheOf(subject.type), subject.type, subject.id);
    const lineage = sessions.find((session) => session.id === sessionId && session.clientId);
    if (!lineage) return false;
    await this.revokeLineage(lineage);
    this.logger.info(`${subject.type}:${subject.id} disconnected OAuth client ${lineage.clientId}`);
    return true;
  }

  async isSessionRevoked(sessionId: string): Promise<boolean> {
    return !!(await this.revokedSessions.get(sessionId));
  }

  /**
   * Counts a token its client holds on that token, so trying client secrets with it ends, and any other on the address
   * it came from. A client that behaves is never refused for a stranger behind the same proxy, and since a token of
   * another client counts as one nobody holds, a refusal tells no caller which tokens exist.
   */
  private async refuseGuess(
    presented: string,
    holder: string | undefined,
    clientId: string | undefined,
    ip: string | null,
  ): Promise<Response | null> {
    const isHeld = !!holder && holder === clientId;
    const verdict = isHeld
      ? await this.rateLimit.consume(`oauth:held:${hashToken(presented)}`, {
          calls: this.triesPerHeldToken,
          windowMs: 60_000,
        })
      : await this.rateLimit.consume(`oauth:unheld:${ip ? addressBlockOf(ip) : "unknown"}`, {
          calls: ip ? this.unheldPerMinute : this.unheldPerMinute * 5,
          windowMs: 60_000,
        });
    if (verdict.ok) return null;
    return Response.json(
      { error: "too_many_requests", error_description: "Too many token requests that failed. Try again later." },
      {
        status: 429,
        headers: { ...OAuthErrors.noStore, "retry-after": String(Math.max(1, Math.ceil(verdict.retryAfterMs / 1000))) },
      },
    );
  }

  private async refreshSessionOf(token: string): Promise<RefreshSession | null> {
    const hash = hashToken(token);
    return (
      (await getRefreshSession(this.userService.userModel.userCache, hash)) ??
      (await getRefreshSession(this.adminService.adminModel.adminCache, hash)) ??
      null
    );
  }

  /** A refresh token is found by its hash in either subject's cache; an access token only with this app's signature. */
  private async lineageOf(token: string): Promise<OauthLineage | null> {
    const refresh = await this.refreshSessionOf(token);
    if (refresh) return refresh;
    const claims = await this.securityService.verify<OauthAccessClaims>(token).catch(() => null);
    return oauthLineageOfAccessClaims(claims);
  }

  // Access tokens are stateless, so the lineage id every one of them carries as `sid` is denied through
  // `RevokedSessions` for as long as any token could live; `AccountMiddleware` and the `/mcp` verifier both ask it.
  private async revokeLineage({ id, subject, subjectId }: OauthLineage) {
    await revokeRefreshSessionBySid(this.cacheOf(subject), subject, subjectId, id);
  }

  private assertSubjectAllowed(subject: OauthSubject) {
    if (subject.type === "admin" && !this.oauthOption.allowAdminSubject)
      throw new Err("oauth.error.adminSubjectNotAllowed", undefined, { statusCode: 403 });
  }

  private cacheOf(subject: RefreshSession["subject"]) {
    return subject === "user" ? this.userService.userModel.userCache : this.adminService.adminModel.adminCache;
  }

  /** From what is kept: a listing must not fetch a metadata document on the account's behalf. */
  private async clientNameOf(clientId: string) {
    const configured = this.oauthOption.clients.find((client) => client.clientId === clientId);
    if (configured) return configured.clientName ?? "";
    return ((await this.clients.get(clientId)) ?? (await this.documentCopies.get(clientId)))?.clientName ?? "";
  }

  private async readDocument(clientId: string): Promise<OAuthClientIdMetadataRead> {
    if (await this.documentFailures.get(clientId)) return { ok: false, reason: "unreachable" };
    const flying = this.#documentReads.get(clientId);
    if (flying) return await flying;
    const flight = this.fetchDocument(clientId).finally(() => this.#documentReads.delete(clientId));
    this.#documentReads.set(clientId, flight);
    return await flight;
  }

  private async fetchDocument(clientId: string): Promise<OAuthClientIdMetadataRead> {
    const { allowedRedirectSchemes, clientIdMetadata } = this.oauthOption;
    const read = await OAuthClientIdMetadata.read(clientId, {
      allowedSchemes: allowedRedirectSchemes,
      ...(clientIdMetadata.refusePrivateAddresses ? {} : { resolve: false }),
    });
    const copy = await this.documentCopies.get(clientId);
    if (read.ok) {
      const client = OauthService.constant(read.client);
      await this.clients.set(clientId, client, { expireAt: dayjs().add(read.ttlMs, "millisecond") });
      if (copy) await this.documentCopies.set(clientId, client, { expireAt: this.copyExpiry() });
    } else if (read.reason === "refused") {
      //? Its host answered, so the next outage must not bring back what the client gave up.
      if (copy) await this.documentCopies.delete(clientId);
    } else {
      const expireAt = dayjs().add(this.documentRetrySeconds, "second");
      await this.documentFailures.set(clientId, true, { expireAt });
      const line = `The metadata document of OAuth client ${new URL(clientId).href} cannot be read`;
      if (copy) this.logger.warn(`${line}, so the copy of ${copy.clientName} stands in for it`);
      else this.logger.info(line);
    }
    return read;
  }

  //? As long as a refresh token lives: a copy decides nothing a token's holder could not do with it, and past this the
  //? answer is a 503, which leaves the client its tokens.
  private copyExpiry() {
    return dayjs().add(this.securityService.refreshTokenDays, "day");
  }

  private async exchangeCode(client: OAuthClientRecord, params: OauthCodeGrantParams, req: Request): Promise<Response> {
    const codeHash = hashToken(params.code);
    const waiting = await this.grants.get(codeHash);
    const identity = waiting && (await this.identityOf({ type: waiting.subjectType, id: waiting.subjectId }));
    // Consumed before it is judged: a code that fails any check below is spent, so a second attempt cannot fish for
    // the one thing it lacked — and of two exchanges racing on one code, only one receives it.
    const grant = await this.grants.getDel(codeHash);
    const invalid = (description: string) => OAuthErrors.token("invalid_grant", description, params.client);
    if (!grant || dayjs(grant.expiresAt).isBefore(dayjs()))
      return invalid("The authorization code is unknown, expired or already used.");
    if (grant.clientId !== client.clientId) return invalid("The authorization code belongs to another client.");
    if (!(await isSameOAuthIssuer(this.oauthOption, req, grant.resource)))
      return invalid("The authorization code belongs to another issuer.");
    // RFC 6749 §4.1.3: the token request may leave redirect_uri out only when the authorization request did.
    const redirectUri =
      params.redirectUri ?? ((await this.implicitRedirects.getDel(grant.requestId)) ? grant.redirectUri : undefined);
    if (redirectUri !== grant.redirectUri) return invalid("redirect_uri does not match the authorization request.");
    if (!OAuthPkce.verify(params.codeVerifier, grant.codeChallenge)) return invalid("PKCE verification failed.");
    if (params.resource && !OAuthAuthorize.sameResource(params.resource, grant.resource))
      return OAuthErrors.token(
        "invalid_target",
        `This server issues tokens for ${grant.resource} only.`,
        params.client,
      );
    if (!identity) return invalid("The account this code was issued for is no longer available.");
    const subject = { type: grant.subjectType, id: grant.subjectId };
    return await this.issue(client, subject, identity, grant.userAgent || undefined, grant.resource);
  }

  private async refresh(
    client: OAuthClientRecord,
    params: OauthRefreshParams,
    req: Request,
    ip: string | null = null,
  ): Promise<Response> {
    const presented = hashToken(params.refreshToken);
    const invalid = (description: string) => OAuthErrors.token("invalid_grant", description, params.client);
    // User and admin sessions live in their own model's cache; the token says nothing about which minted it.
    const userCache = this.userService.userModel.userCache;
    const adminCache = this.adminService.adminModel.adminCache;
    const cache = (await getRefreshSession(userCache, presented)) ? userCache : adminCache;
    // Checked before rotating: a request naming another client must not spend the legitimate client's token.
    const stored = await getRefreshSession(cache, presented);
    if (!stored) return invalid("The refresh token is unknown, expired, revoked or already used.");
    if (stored.clientId !== client.clientId) return invalid("The refresh token belongs to another client.");
    const targetResource = stored.resource || this.oauthOption.resource;
    if (!(await isSameOAuthIssuer(this.oauthOption, req, targetResource)))
      return invalid("The refresh token belongs to another issuer.");
    if (params.resource && !OAuthAuthorize.sameResource(params.resource, targetResource))
      return OAuthErrors.token(
        "invalid_target",
        `This server issues tokens for ${targetResource} only.`,
        params.client,
      );
    const subject = { type: stored.subject, id: stored.subjectId };
    const identity = await this.identityOf(subject);
    if (!identity) return invalid("The account this token was issued for is no longer available.");
    const next = this.securityService.createRefreshToken();
    const caller: SigninDevice = {
      userAgent: SigninClient.userAgentOf(req.headers),
      network: SigninClient.networkOf(ip),
    };
    const session = await this.rotate(cache, presented, next, client, caller);
    if (!session) return invalid("The refresh token is unknown, expired, revoked or already used.");
    return await this.mint(client, subject, identity, session.id, next.refreshToken, targetResource);
  }

  /**
   * A reuse past the grace window revokes that token's lineage, never the account: another MCP client, the browser
   * and every other grant keep their sessions, and the client whose stale token this was is named in the log.
   */
  private async rotate(
    cache: Parameters<typeof rotateRefreshSession>[0],
    presented: string,
    next: ReturnType<srv.util.SecurityService["createRefreshToken"]>,
    client: OAuthClientRecord,
    caller?: SigninDevice,
  ) {
    try {
      return await rotateRefreshSession(cache, presented, next.refreshTokenHash, next.refreshTokenExpiresAt, {
        graceMs: refreshRotationGraceMs,
        reuseRevokes: "lineage",
        clientId: client.clientId,
        caller,
      });
    } catch (error) {
      if (!isFinalRefreshError(error)) throw error;
      const reason = oauthErrorReason(error);
      // An unknown hash is the normal miss on the first of the two caches; anything else is worth a line.
      if (reason !== "shared.error.invalidRefreshToken")
        this.logger.warn(`OAuth refresh refused for client ${client.clientId}: ${reason}`);
      return null;
    }
  }

  /**
   * The claims a browser session carries, read from the live account so a role change reaches the next token; null once
   * the account may hold no grant. Asked before a code is spent or a token rotated: a client told `invalid_grant` throws
   * its tokens away, so a database away for a moment has to leave it one that works on the next try.
   */
  private async identityOf(subject: OauthSubject): Promise<OauthIdentity | null> {
    try {
      this.assertSubjectAllowed(subject);
      if (subject.type === "admin") return { me: await this.adminService.getMe(subject.id) };
      return { self: await this.userService.makeSelf(await this.userService.getActiveUser(subject.id)) };
    } catch (error) {
      const isRefusal =
        error instanceof NoDocumentError ||
        Err.is(error, "user.error.userNotActive") ||
        Err.is(error, "oauth.error.adminSubjectNotAllowed");
      if (!isRefusal) throw error;
      this.logger.warn(`OAuth token for ${subject.type}:${subject.id} refused: ${oauthErrorReason(error)}`);
      return null;
    }
  }

  private async issue(
    client: OAuthClientRecord,
    subject: OauthSubject,
    identity: OauthIdentity,
    userAgent?: string,
    resource = this.oauthOption.resource,
  ): Promise<Response> {
    const { refreshToken, refreshTokenHash, refreshTokenExpiresAt } = this.securityService.createRefreshToken();
    //? A client whose `grant_types` leave `refresh_token` out uses none. Its session is still kept, for the list of
    //? connected apps and for revoking it, as long as its access token lives.
    const refreshes = client.grantTypes.includes("refresh_token");
    const expiresAt = refreshes ? refreshTokenExpiresAt : this.accessExpiry().toDate();
    const model = subject.type === "user" ? this.userService.userModel : this.adminService.adminModel;
    //? The main resource goes unnamed, so a connected app follows the option when it changes; another one is what the
    //? person agreed to, and falls back to nothing wider.
    const isMain = OAuthAuthorize.sameResource(resource, this.oauthOption.resource);
    const session = await model.createRefreshSession(
      subject.id,
      refreshTokenHash,
      expiresAt,
      userAgent,
      client.clientId,
      isMain ? {} : { resource },
    );
    return await this.mint(client, subject, identity, session.id, refreshes ? refreshToken : undefined, resource);
  }

  /** The identity plus the OAuth claims: `AccountMiddleware` reads `self`/`me` as before, `McpAuth` reads `aud`. */
  private async mint(
    client: OAuthClientRecord,
    subject: OauthSubject,
    identity: OauthIdentity,
    sid: string,
    refreshToken: string | undefined,
    resource: string,
  ) {
    const iss = issuerForOAuthResource(this.oauthOption, resource);
    const { jwt } = await this.securityService.signAccessToken(
      { ...identity, iss, aud: resource, client_id: client.clientId, sub: `${subject.type}:${subject.id}` },
      { sid, jti: crypto.randomUUID(), expiresAt: this.accessExpiry() },
    );
    return OAuthToken.success({ accessToken: jwt, expiresIn: this.oauthOption.accessTokenSeconds, refreshToken });
  }

  // Counted from the last token, not from the registration: a hosted client may register once for all its people.
  // A document's copy is made here and not where it is read, as anyone may name a document at `/oauth/authorize`.
  private async keepClient(client: OAuthClientRecord) {
    const { clientId, source } = client;
    try {
      if (source === "dynamic") {
        const expireAt = dayjs().add(this.clientDays, "day");
        await this.clients.set(clientId, OauthService.constant(client), { expireAt });
      }
      //? Nothing was read when the copy itself answered, so using it does not make it last longer.
      const read = source === "metadataDocument" ? await this.clients.get(clientId) : null;
      if (read) await this.documentCopies.set(clientId, read, { expireAt: this.copyExpiry() });
    } catch (error) {
      this.logger.warn(`OAuth client ${clientId} keeps its former expiry: ${oauthErrorReason(error)}`);
    }
  }

  private accessExpiry() {
    return dayjs().add(this.oauthOption.accessTokenSeconds, "second");
  }

  private requestExpiry(request: cnst.OauthRequest) {
    return dayjs(request.createdAt).add(this.requestMinutes, "minute");
  }

  private static unavailable(retrySeconds = 5) {
    return Response.json(
      { error: "temporarily_unavailable", error_description: "The server cannot answer right now. Try again shortly." },
      { status: 503, headers: { ...OAuthErrors.noStore, "retry-after": String(retrySeconds) } },
    );
  }

  private static constant(client: OAuthClientRecord): cnst.OauthClient {
    return new cnst.OauthClient({
      ...client,
      grantsKnown: true,
      clientName: client.clientName ?? "",
      clientSecretHash: client.clientSecretHash ?? "",
    });
  }
}
