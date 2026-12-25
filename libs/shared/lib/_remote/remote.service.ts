import { oauthSubjectOf, type RemoteVault, type ResolvedRemoteOptions, type SerAccount } from "@libs/shared/srvkit";
import { dayjs } from "akanjs/base";
import { McpOAuthClient } from "akanjs/common";
import {
  type RemoteAuthServer,
  type RemoteClient,
  RemoteError,
  RemoteMcp,
  RemoteOAuth,
  RemoteSource,
  type RemoteTokens,
} from "akanjs/server";
import { serve } from "akanjs/service";

import * as cnst from "../cnst";
import { Err } from "../dict";

export interface RemoteRef {
  name: string;
  url: string;
  description: string;
  allow?: readonly string[];
}

interface StoredClient {
  clientId: string;
  clientSecret: string;
  /** Epoch ms; absent on a registration an earlier version stored. */
  registeredAt?: number;
}

export class RemoteService extends serve("remote" as const, ({ use, memory }) => ({
  remoteOption: use<ResolvedRemoteOptions>(),
  grants: memory(Map, { of: cnst.RemoteGrant }),
  authorizations: memory(Map, { of: cnst.RemoteAuthorization }),
  clients: memory(Map, { of: String }),
  unanswered: memory(Map, { of: String }),
  disconnected: memory(Map, { of: Boolean }),
})) {
  readonly authorizationMinutes = 10;
  readonly grantDays = 90;
  readonly clientDays = 60;
  readonly unansweredDays = 1;
  //? A person who only closed the remote's page looks the same as one it refused, so a registration is replaced on that
  //? sign alone no more than once an hour: remotes limit how many an address may make.
  readonly reregisterMinutes = 60;
  //? A remote that names no lifetime is asked again within the hour, as an akan server's own tokens last.
  readonly defaultAccessSeconds = 3600;
  readonly renewAheadSeconds = 60;
  readonly resourceAskMs = 3000;
  readonly resourceKeptMinutes = { named: 10, unnamed: 1 };
  readonly #renewals = new Map<string, Promise<string | null>>();
  readonly #resources = new Map<string, { resource: string | null; keptUntil: number }>();

  sources(account: SerAccount | null, remotes: readonly RemoteRef[]): RemoteSource[] {
    const subjectId = this.subjectOf(account);
    return remotes.map((remote) => this.source(subjectId, remote));
  }

  /** The MCP address a server names as its own (RFC 9728), or `null` when it names none or cannot be reached. */
  async resourceOf(input: string): Promise<string | null> {
    const kept = this.#resources.get(input);
    if (kept && kept.keptUntil > Date.now()) return kept.resource;
    const resource = await this.askResource(input);
    const minutes = resource ? this.resourceKeptMinutes.named : this.resourceKeptMinutes.unnamed;
    this.#resources.set(input, { resource, keptUntil: Date.now() + minutes * 60_000 });
    return resource;
  }

  /** The address to send the browser to, or `""` when the remote asked for no sign-in and is connected already. */
  async connect(account: SerAccount | null, input: string): Promise<string> {
    const subjectId = this.subjectOf(account);
    const url = this.endpointOf(input);
    const { fetcher, redirectUri, vault } = this.remoteOption;
    const challenge = await this.challengeOf(url);
    if (challenge === null) {
      await this.store(new cnst.RemoteGrant({ subjectId, url, accessExpiresAt: dayjs(), connectedAt: dayjs() }));
      return "";
    }
    const server = await this.reached(() => RemoteOAuth.discover(fetcher, url, challenge));
    const key = RemoteService.keyOf(subjectId, url);
    const client = await this.clientOf(server, await this.unanswered.get(key));
    const { verifier, challenge: codeChallenge, state } = RemoteOAuth.pkce();
    const authorization = new cnst.RemoteAuthorization({
      state,
      subjectId,
      url,
      verifier,
      redirectUri,
      issuer: server.issuer,
      sendsIss: server.sendsIss ?? false,
      tokenEndpoint: server.tokenEndpoint,
      revocationEndpoint: server.revocationEndpoint ?? "",
      resource: server.resource,
      clientId: client.clientId,
      clientSecret: vault.seal(client.clientSecret ?? "", RemoteService.registrationOf(server.issuer, redirectUri)),
    });
    await this.authorizations.set(state, authorization, {
      expireAt: dayjs().add(this.authorizationMinutes, "minute"),
    });
    await this.unanswered.set(key, client.clientId, { expireAt: dayjs().add(this.unansweredDays, "day") });
    return RemoteOAuth.authorizeUrl(server, {
      clientId: client.clientId,
      redirectUri,
      state,
      challenge: codeChallenge,
    });
  }

  async complete(
    account: SerAccount | null,
    { state, code, iss }: { state: string; code: string; iss?: string | null },
  ): Promise<cnst.RemoteConnection> {
    const subjectId = this.subjectOf(account);
    //? Taken out before anything is checked, so one `state` is answered once whatever the answer.
    const authorization = state ? await this.authorizations.getDel(state) : null;
    if (!authorization) throw new Err("remote.error.authorizationNotFound", undefined, { statusCode: 400 });
    if (authorization.subjectId !== subjectId)
      throw new Err("remote.error.authorizationBoundToAnotherAccount", undefined, { statusCode: 403 });
    await this.unanswered.delete(RemoteService.keyOf(subjectId, authorization.url));
    //? Without the iss check a response from one authorization server can be replayed at another.
    if (!McpOAuthClient.isAnswerOf(authorization, iss))
      throw new Err("remote.error.issuerMismatch", undefined, { statusCode: 400 });
    if (!code) throw new Err("remote.error.authorizationRefused", undefined, { statusCode: 400 });
    const { fetcher, vault } = this.remoteOption;
    const client = this.client(
      authorization,
      RemoteService.registrationOf(authorization.issuer, authorization.redirectUri),
    );
    const { verifier, redirectUri } = authorization;
    const tokens = await RemoteOAuth.exchange(fetcher, authorization, { code, verifier, redirectUri, client }).catch(
      async (error: unknown) => {
        await this.forgetClient(error, authorization);
        throw RemoteService.refusal(error);
      },
    );
    const grant = new cnst.RemoteGrant({
      subjectId,
      url: authorization.url,
      issuer: authorization.issuer,
      tokenEndpoint: authorization.tokenEndpoint,
      revocationEndpoint: authorization.revocationEndpoint,
      resource: authorization.resource,
      clientId: authorization.clientId,
      clientSecret: vault.seal(
        client.clientSecret ?? "",
        RemoteService.sealedAt({ subjectId, url: authorization.url }, "clientSecret"),
      ),
      ...this.sealed({ subjectId, url: authorization.url }, tokens, ""),
      connectedAt: dayjs(),
    });
    await this.store(grant);
    this.logger.info(`remote connected: user ${subjectId} → ${new URL(grant.url).host}`);
    return RemoteService.connectionOf(grant);
  }

  async disconnect(account: SerAccount | null, input: string): Promise<boolean> {
    const key = RemoteService.keyOf(this.subjectOf(account), this.endpointOf(input));
    const connected = await this.grants.get(key);
    if (!connected) return false;
    //? Noted before the grant is taken out: a renewal on its way that stores after that looks for this next.
    const endedId = `${key} ${connected.connectedAt.valueOf()}`;
    await this.disconnected.set(endedId, true, { expireAt: dayjs().add(1, "hour") });
    const grant = await this.grants.getDel(key);
    if (grant) await this.revoke(grant);
    return !!grant;
  }

  async listConnections(account: SerAccount | null): Promise<cnst.RemoteConnection[]> {
    const subjectId = this.subjectOf(account);
    const prefix = RemoteService.keyOf(subjectId, "");
    const keys = (await this.grants.keys()).filter((key) => key.startsWith(prefix));
    const grants = await Promise.all(keys.map(async (key) => await this.grants.get(key)));
    return grants.flatMap((grant) => (grant ? [RemoteService.connectionOf(grant)] : []));
  }

  /** A static app's screen as the remote drew it for this account, or `""` when it sent none. */
  async screen(account: SerAccount | null, input: string, tool: string, args: string): Promise<string> {
    const source = this.source(this.subjectOf(account), { name: "screen", url: input, description: "" });
    const parsed = RemoteService.argumentsOf(args);
    const screen = await this.reached(() => source.screen(tool, parsed));
    return screen?.html ?? "";
  }

  /** An app's view document, framed for a sandboxed frame, or `""` when the remote lists no such view. */
  async view(account: SerAccount | null, input: string, uri: string): Promise<string> {
    const source = this.source(this.subjectOf(account), { name: "view", url: input, description: "" });
    return (await this.reached(() => source.view(uri))) ?? "";
  }

  /** A call the framed view makes at its own server, as JSON: raw values, which go to that frame and nowhere else. */
  async viewCall(account: SerAccount | null, input: string, tool: string, args: string): Promise<string> {
    const source = this.source(this.subjectOf(account), { name: "view", url: input, description: "" });
    const parsed = RemoteService.argumentsOf(args);
    const answer = await this.reached(() => source.viewCall(tool, parsed));
    if (!answer) throw new Err("remote.error.viewCallRefused", undefined, { statusCode: 400 });
    const { content, structuredContent, _meta, isError } = answer;
    return JSON.stringify({
      content,
      ...(structuredContent ? { structuredContent } : {}),
      ...(_meta ? { _meta } : {}),
      isError,
    });
  }

  endpointOf(input: string): string {
    const { enabled, fetcher, allowUrl } = this.remoteOption;
    if (!enabled) throw new Err("remote.error.disabled", undefined, { statusCode: 404 });
    try {
      const url = RemoteSource.endpointOf(fetcher, input);
      if (!allowUrl(new URL(url)))
        throw new RemoteError("remoteUrlRejected", "This app does not connect that address.");
      return url;
    } catch (error) {
      throw RemoteService.refusal(error);
    }
  }

  private async askResource(input: string): Promise<string | null> {
    try {
      const url = new URL(this.endpointOf(input));
      const { status, text } = await this.remoteOption.fetcher.send(
        `${url.origin}/.well-known/oauth-protected-resource${url.pathname}`,
        { signal: AbortSignal.timeout(this.resourceAskMs), maxBytes: 64 * 1024 },
      );
      const { resource } = status === 200 ? (JSON.parse(text) as { resource?: unknown }) : {};
      return typeof resource === "string" ? (URL.parse(resource)?.href ?? null) : null;
    } catch {
      //? A refused address, a timeout and a body that is no JSON all mean the same: no server to list.
      return null;
    }
  }

  private source(subjectId: string, { name, url: input, description, allow }: RemoteRef): RemoteSource {
    const { fetcher, clientName } = this.remoteOption;
    const url = this.endpointOf(input);
    const key = RemoteService.keyOf(subjectId, url);
    return new RemoteSource({
      name,
      url,
      description,
      ...(allow ? { allow } : {}),
      fetcher,
      clientName,
      access: { token: () => this.token(key), renew: () => this.renew(key) },
    });
  }

  //? `""` is a connection that carries no credential; `null` is no connection.
  private async token(key: string): Promise<string | null> {
    const grant = await this.grants.get(key);
    if (!grant) return null;
    if (!grant.tokenEndpoint) return "";
    const access = this.remoteOption.vault.open(grant.access, RemoteService.sealedAt(grant, "access"));
    const fresh = dayjs(grant.accessExpiresAt).isAfter(dayjs().add(this.renewAheadSeconds, "second"));
    return access && fresh ? access : await this.renew(key);
  }

  //? One flight per connection in this process: a refresh token spent twice closes the grant at an akan remote once
  //? its thirty-second rotation grace is over. Another instance's rotation is met by reading the grant again first.
  private renew(key: string): Promise<string | null> {
    const flying = this.#renewals.get(key);
    if (flying) return flying;
    const flight = this.rotate(key).finally(() => this.#renewals.delete(key));
    this.#renewals.set(key, flight);
    return flight;
  }

  private async rotate(key: string): Promise<string | null> {
    const { fetcher, vault } = this.remoteOption;
    const grant = await this.grants.get(key);
    if (!grant?.tokenEndpoint) return grant ? "" : null;
    const refreshToken = vault.open(grant.refresh, RemoteService.sealedAt(grant, "refresh"));
    if (!refreshToken) return await this.drop(key, grant, "it holds no refresh token");
    const { access, refresh } = grant;
    try {
      const client = this.client(grant, RemoteService.sealedAt(grant, "clientSecret"));
      const tokens = await RemoteOAuth.refresh(fetcher, grant, { refreshToken, client });
      Object.assign(grant, this.sealed(grant, tokens, grant.refresh));
      const isDisconnected = async () => !!(await this.disconnected.get(`${key} ${grant.connectedAt.valueOf()}`));
      if (!(await isDisconnected())) {
        await this.store(grant);
        if (!(await isDisconnected())) return tokens.accessToken;
        await this.grants.delete(key);
      }
      await this.revoke(grant);
      return null;
    } catch (error) {
      //? Only a refusal ends the connection: a remote that is down for a minute keeps its grant.
      if (!(error instanceof RemoteError) || error.code !== "remoteOAuth") throw error;
      const { issuer, clientId } = grant;
      await this.forgetClient(error, { issuer, clientId, redirectUri: this.remoteOption.redirectUri });
      //? A server that rotates refuses the second use of a refresh token another instance has just spent; that
      //? instance's stored renewal stands.
      const current = await this.grants.get(key);
      const renewed = current && (current.refresh !== refresh || current.access !== access) ? current.access : "";
      const renewedAccess = vault.open(renewed, RemoteService.sealedAt(grant, "access"));
      if (renewedAccess) return renewedAccess;
      return await this.drop(key, grant, error.message);
    }
  }

  private async revoke(grant: cnst.RemoteGrant) {
    const { fetcher, vault } = this.remoteOption;
    const token =
      vault.open(grant.refresh, RemoteService.sealedAt(grant, "refresh")) ||
      vault.open(grant.access, RemoteService.sealedAt(grant, "access"));
    if (!grant.revocationEndpoint || !token) return;
    const client = this.client(grant, RemoteService.sealedAt(grant, "clientSecret"));
    await RemoteOAuth.revoke(fetcher, grant.revocationEndpoint, token, client);
  }

  private async drop(key: string, grant: cnst.RemoteGrant, reason: string): Promise<string | null> {
    //? The store has no compare-and-delete: a renewal another instance stored meanwhile is taken out and put back.
    const removed = await this.grants.getDel(key);
    if (removed && (removed.refresh !== grant.refresh || removed.access !== grant.access)) {
      await this.grants.setIfAbsent(key, removed, { expireAt: dayjs().add(this.grantDays, "day") });
      return this.remoteOption.vault.open(removed.access, RemoteService.sealedAt(removed, "access")) || null;
    }
    this.logger.warn(`remote connection closed: user ${grant.subjectId} → ${new URL(grant.url).host}: ${reason}`);
    return null;
  }

  private sealed(
    at: Pick<cnst.RemoteGrant, "subjectId" | "url">,
    { accessToken, refreshToken, expiresAt }: RemoteTokens,
    keptRefresh: string,
  ) {
    const { vault } = this.remoteOption;
    return {
      access: vault.seal(accessToken, RemoteService.sealedAt(at, "access")),
      //? A server that rotates sends the next refresh token; one that does not leaves the stored one standing.
      refresh: refreshToken ? vault.seal(refreshToken, RemoteService.sealedAt(at, "refresh")) : keptRefresh,
      accessExpiresAt: expiresAt ? dayjs(expiresAt) : dayjs().add(this.defaultAccessSeconds, "second"),
    };
  }

  private async store(grant: cnst.RemoteGrant) {
    await this.grants.set(RemoteService.keyOf(grant.subjectId, grant.url), grant, {
      expireAt: dayjs().add(this.grantDays, "day"),
    });
  }

  /** `null`: the remote lists its tools to a caller with no credential, so there is nothing to sign in to. */
  private async challengeOf(url: string): Promise<string | null> {
    try {
      await new RemoteMcp(this.remoteOption.fetcher, url, null, {
        clientName: this.remoteOption.clientName,
      }).listTools();
      return null;
    } catch (error) {
      if (error instanceof RemoteError && error.code === "remoteUnauthorized") return error.data?.challenge ?? "";
      throw RemoteService.refusal(error);
    }
  }

  //? One registration per authorization server and callback, shared by every account: the client is this app.
  //? `unanswered` is the client this account was last sent there with, unless it came back: a server that knows the
  //? client no more says so on its own page, where only the person sees it.
  private async clientOf(server: RemoteAuthServer, unanswered: string | undefined): Promise<RemoteClient> {
    const { fetcher, redirectUri, clientName, vault } = this.remoteOption;
    const key = RemoteService.clientKeyOf(server.issuer, redirectUri);
    const registration = RemoteService.registrationOf(server.issuer, redirectUri);
    const known = RemoteService.parseClient(await this.clients.get(key), vault, registration);
    const settledAt = dayjs().subtract(this.reregisterMinutes, "minute");
    if (known && (known.clientId !== unanswered || dayjs(known.registeredAt).isAfter(settledAt))) return known;
    try {
      const client = await RemoteOAuth.register(fetcher, server, { redirectUri, clientName });
      const clientSecret = vault.seal(client.clientSecret ?? "", registration);
      const stored = JSON.stringify({ clientId: client.clientId, clientSecret, registeredAt: Date.now() });
      await this.clients.set(key, stored, { expireAt: dayjs().add(this.clientDays, "day") });
      return client;
    } catch (error) {
      if (known) return known;
      throw RemoteService.refusal(error);
    }
  }

  private async forgetClient(
    error: unknown,
    { issuer, redirectUri, clientId }: { issuer: string; redirectUri: string; clientId: string },
  ) {
    if (!(error instanceof RemoteError) || error.data?.oauthError !== "invalid_client" || !issuer) return;
    const key = RemoteService.clientKeyOf(issuer, redirectUri);
    const registration = RemoteService.registrationOf(issuer, redirectUri);
    const known = RemoteService.parseClient(await this.clients.get(key), this.remoteOption.vault, registration);
    //? Another account may have registered anew since this one's sign-in or connection began.
    if (known?.clientId === clientId) await this.clients.delete(key);
  }

  private client(record: { clientId: string; clientSecret: string }, context: readonly string[]): RemoteClient {
    const clientSecret = this.remoteOption.vault.open(record.clientSecret, context);
    return { clientId: record.clientId, ...(clientSecret ? { clientSecret } : {}) };
  }

  private async reached<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      throw RemoteService.refusal(error);
    }
  }

  private subjectOf(account: SerAccount | null): string {
    const subject = oauthSubjectOf(account, { allowAdmin: false });
    if (!subject) throw new Err("remote.error.notSignedIn", undefined, { statusCode: 401 });
    return subject.id;
  }

  private static parseClient(
    stored: string | undefined,
    vault: RemoteVault,
    context: readonly string[],
  ): (RemoteClient & { registeredAt: number }) | null {
    if (!stored) return null;
    try {
      const { clientId, clientSecret, registeredAt = 0 } = JSON.parse(stored) as Partial<StoredClient>;
      if (!clientId) return null;
      const secret = vault.open(clientSecret ?? "", context);
      //? A secret that no longer opens would sign every user in as a public client, which the server refuses.
      if (clientSecret && !secret) return null;
      return { clientId, registeredAt, ...(secret ? { clientSecret: secret } : {}) };
    } catch {
      return null;
    }
  }

  private static refusal(error: unknown): unknown {
    if (!(error instanceof RemoteError)) return error;
    if (error.code === "remoteUrlRejected")
      return new Err("remote.error.urlRejected", { reason: error.message }, { statusCode: 400 });
    if (error.code === "remoteOAuth")
      return new Err("remote.error.signInRefused", { reason: error.message }, { statusCode: 502 });
    return new Err("remote.error.unreachable", { reason: error.message }, { statusCode: 502 });
  }

  private static argumentsOf(args: string): Record<string, unknown> {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(args || "{}");
    } catch {
      parsed = null;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Err("remote.error.badArguments", undefined, { statusCode: 400 });
    return parsed as Record<string, unknown>;
  }

  private static sealedAt(
    { subjectId, url }: Pick<cnst.RemoteGrant, "subjectId" | "url">,
    field: "access" | "refresh" | "clientSecret",
  ): string[] {
    return [subjectId, url, field];
  }

  private static clientKeyOf(issuer: string, redirectUri: string): string {
    return `${issuer} ${redirectUri}`;
  }

  private static registrationOf(issuer: string, redirectUri: string): string[] {
    return [issuer, redirectUri, "clientSecret"];
  }

  private static keyOf(subjectId: string, url: string): string {
    return `${subjectId} ${url}`;
  }

  private static connectionOf({ url, connectedAt }: cnst.RemoteGrant): cnst.RemoteConnection {
    return new cnst.RemoteConnection({ url, host: new URL(url).host, connectedAt });
  }
}
