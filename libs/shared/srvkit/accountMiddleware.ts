import { resolveJwt, resolveJwtSecret } from "@libs/util/srvkit";
import { getEnv } from "akanjs/base";
import { CookieJar, Logger, readSessionToken } from "akanjs/common";
import type { Account } from "akanjs/fetch";
import type { Middleware, SignalContext } from "akanjs/signal";
import { Err } from "../lib/dict";
import type { ModulesOptions } from "../lib/option";
import type { AuthTokenMeta } from "./account";
import type { AccessAccount, ReqType } from "./accountMiddleware.helper";
import { isAgentToken } from "./agentCall";
import type { CallerAccount } from "./callerAccount";
import { isOauthServerClientId } from "./oauthClientRecord";
import type { OAuthStaticClient } from "./oauthServer";
import { RevokedSessions } from "./revokedSessions";
import { SelfSeen } from "./selfSeen";
import { SigninClient } from "./signinClient";
import { WebSession } from "./webSession";

type ScopedAccount = AccessAccount & AuthTokenMeta & { self?: unknown; me?: unknown; exp?: number };

interface VerifiedToken {
  authorization: string | undefined;
  account: ScopedAccount;
}

export class AccountMiddleware implements Middleware {
  static readonly refName = "AccountMiddleware";
  static readonly passesAnswer = true;
  static readonly #logger = new Logger("AccountMiddleware");
  //? A socket re-presents the same token on every frame, and its signature verifies the same way until it expires;
  //? the revocation check below is not cached, so a revoked session still loses the next frame.
  static readonly #verifiedBySocket = new WeakMap<object, VerifiedToken>();
  static readonly #refusalQuietMs = 10 * 60_000;
  static readonly #refusalsKept = 1_000;
  static readonly #refusalsLogged = new Map<string, { at: number; quiet: number }>();

  // `mcp: false`, `mcp: "agent"` and `setMcp({ excludeEndpoints })` (handed in as `offShelfEndpoints`) keep an endpoint
  // off the MCP shelf only, and `/mcp` never publishes a pubsub or a message; without this an MCP client's OAuth token
  // sent straight over HTTP or a socket would still reach them. A call `/mcp` dispatches runs in-process with origin `mcp`, so it is never one; a guard that refuses
  // agents (`Person`) keeps its own refusal; a token an app mints for its own client answers to that
  // app's policy, which may grant an off-shelf endpoint.
  static #assertOnShelf(
    context: SignalContext,
    account: Account,
    oauthClients: OAuthStaticClient[],
    offShelfEndpoints: ReadonlySet<string>,
  ) {
    const { client_id: clientId } = account as { client_id?: unknown };
    if (typeof clientId !== "string" || !isOauthServerClientId(clientId, oauthClients)) return;
    if (context.origin === "mcp") return;
    const signalOption = context.endpointInfo?.signalOption;
    const endpointType = context.endpointInfo?.type;
    const ridesSocket = endpointType === "pubsub" || endpointType === "message";
    if (!ridesSocket && (signalOption?.mcp ?? true) === true && !offShelfEndpoints.has(context.key)) return;
    if ((signalOption?.guards ?? []).some((guard) => (guard as { agents?: boolean }).agents === false)) return;
    AccountMiddleware.#logRefusal(clientId, (account as { sid?: unknown }).sid, context.key);
    throw new Err.Forbidden("shared.error.agentTokenNotAllowed");
  }

  static #logRefusal(clientId: string, sid: unknown, key: string) {
    const id = `${clientId}\0${typeof sid === "string" ? sid : ""}\0${key}`;
    const now = Date.now();
    const logged = AccountMiddleware.#refusalsLogged.get(id);
    if (logged && now - logged.at < AccountMiddleware.#refusalQuietMs) {
      logged.quiet += 1;
      AccountMiddleware.#logger.debug(`OAuth token of client ${clientId} refused at ${key} again`);
      return;
    }
    const since = logged?.quiet ? `, ${logged.quiet} more since the last warning` : "";
    AccountMiddleware.#logger.warn(`OAuth token of client ${clientId} refused at ${key}${since}`);
    AccountMiddleware.#refusalsLogged.delete(id);
    AccountMiddleware.#refusalsLogged.set(id, { at: now, quiet: 0 });
    const [oldest] = AccountMiddleware.#refusalsLogged.keys();
    if (AccountMiddleware.#refusalsLogged.size > AccountMiddleware.#refusalsKept && oldest !== undefined)
      AccountMiddleware.#refusalsLogged.delete(oldest);
  }

  // Each identity in a token answers to its own session, so an admin session revoked alone drops only `me`. A token
  // minted before the per-scope ids carries one `sid` for whatever it holds.
  static async withoutRevoked(account: ScopedAccount): Promise<Account | null> {
    if (isAgentToken(account) || (!account.selfSid && !account.meSid))
      return (await RevokedSessions.has(account.sid, { failClosed: !!account.me })) ? null : account;
    const [selfRevoked, meRevoked] = await Promise.all([
      RevokedSessions.has(account.selfSid),
      RevokedSessions.has(account.meSid, { failClosed: true }),
    ]);
    const { self, me, ...rest } = account;
    return {
      ...rest,
      ...(self && !selfRevoked ? { self } : {}),
      ...(me && !meRevoked ? { me } : {}),
    } as Account;
  }

  static async #liveOf(account: ScopedAccount) {
    return account.tokenType === "access" ? await AccountMiddleware.withoutRevoked(account) : null;
  }

  // The one reading of a bearer token for a route that answers before the middleware runs.
  static async bearerAccountOf(
    jwtSecret: string,
    authorization: string | undefined,
    afterExpiry?: string,
  ): Promise<Account | null> {
    const anonymous = AccountMiddleware.#anonymous();
    return await AccountMiddleware.#liveOf(await resolveJwt(jwtSecret, authorization, anonymous, afterExpiry));
  }

  static #anonymous() {
    const { appName, environment } = getEnv();
    return { appName, environment } as unknown as ScopedAccount;
  }

  //? An agent token is never carried: a cookie holding one would lend an MCP client's grant to a first-party token.
  static async sessionAccountOf(jwtSecret: string, jwt: string | undefined): Promise<Account | undefined> {
    const account = await AccountMiddleware.bearerAccountOf(jwtSecret, jwt ? `Bearer ${jwt}` : undefined);
    return account && !isAgentToken(account) ? account : undefined;
  }

  async use(env: ModulesOptions) {
    const { appName, environment } = getEnv();
    const jwtSecret = resolveJwtSecret(appName, environment, env.security?.jwtSecret);
    const oauthClients = env.oauth?.clients ?? [];
    const offShelfEndpoints = new Set(env.offShelfEndpoints);
    return async (context: SignalContext, next: () => Promise<unknown>) => {
      const req = (
        context.transport === "http" ? context.getHttpContext().req : context.getWebSocketContext().ws.data
      ) as Partial<ReqType>;
      const cookieJwt = readSessionToken(CookieJar.parse(req.headers?.get("cookie"))).token;
      const cookie = cookieJwt ? `Bearer ${cookieJwt}` : undefined;
      const header = req.headers?.get("authorization") ?? undefined;
      const authorization = header ?? cookie;
      //? A tab keeps the token it loaded with after a page load or another tab renewed the session cookie.
      const resolve = () =>
        resolveJwt<ScopedAccount>(
          jwtSecret,
          authorization,
          AccountMiddleware.#anonymous(),
          header ? cookie : undefined,
        );
      const account =
        context.transport === "websocket"
          ? await AccountMiddleware.#verifiedOnSocket(req, authorization, resolve)
          : await resolve();
      const live = await AccountMiddleware.#liveOf(account);
      if (live) AccountMiddleware.#assertOnShelf(context, live, oauthClients, offShelfEndpoints);
      const seenUserId = AccountMiddleware.#seenUserIdOf(context, live);
      if (seenUserId) SelfSeen.note(seenUserId);
      const caller = live ?? ({ appName, environment } as Account);
      try {
        SigninClient.remember(caller, req.headers, context.getClientIp());
      } catch {
        //? The device only labels a session: a request whose address cannot be read must still authenticate.
      }
      Object.assign(req, {
        account: caller,
        userAgent: req.headers?.get("user-agent") ?? undefined,
      });
      return await WebSession.answering(context.transport === "http" ? (req as Request) : undefined, next);
    };
  }

  static #seenUserIdOf(context: SignalContext, live: Account | null) {
    if (!live || isAgentToken(live) || context.origin === "mcp") return null;
    const { self } = live as CallerAccount;
    const isLiveMember = !!self?.id && !self.removedAt && Array.isArray(self.roles) && self.roles.includes("user");
    return isLiveMember ? self.id : null;
  }

  // A copy per frame, so nothing a frame's handlers write onto the account reaches the next one.
  static async #verifiedOnSocket(
    socket: object,
    authorization: string | undefined,
    resolve: () => Promise<ScopedAccount>,
  ): Promise<ScopedAccount> {
    const verified = AccountMiddleware.#verifiedBySocket.get(socket);
    const reusable =
      !!verified &&
      verified.authorization === authorization &&
      (verified.account.exp === undefined || verified.account.exp * 1000 > Date.now());
    if (verified && reusable) return { ...verified.account };
    const account = await resolve();
    AccountMiddleware.#verifiedBySocket.set(socket, { authorization, account });
    return { ...account };
  }
}
