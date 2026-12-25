import { hostOnlyCookieKey, isFinalRefreshError, refreshAttemptKey, refreshBeforeMs } from "@libs/shared/common";
import { CookieJar, decodeJwtPayload, isOwnAuthToken, Logger, readSessionToken } from "akanjs/common";
import { SignalContext } from "akanjs/signal";

import { SigninClient, type SigninDevice } from "./signinClient";
import { expireCookie, readRefreshTokenCookie, type RefreshKind, sessionSetCookies } from "./ssoHelper";

export interface RenewedSession {
  jwt: string;
  refreshToken?: string | null;
}

export type SessionRenewer = (
  refreshToken: string,
  jwt: string | undefined,
  device?: SigninDevice,
  attemptId?: string,
) => Promise<RenewedSession>;

interface SessionClaims {
  exp?: number;
  self?: unknown;
  me?: unknown;
}

interface ScopeOutcome {
  scope: RefreshKind;
  refreshToken: string | null | undefined;
}

export class SessionRenewal {
  static readonly #logger = new Logger("SessionRenewal");
  static readonly #scopes = ["user", "admin"] as const;
  static readonly #renewers = new Map<RefreshKind, SessionRenewer>();

  static use(scope: RefreshKind, renew: SessionRenewer | null) {
    if (renew) SessionRenewal.#renewers.set(scope, renew);
    else SessionRenewal.#renewers.delete(scope);
  }

  static async setCookiesFor(request: Request, now = Date.now()): Promise<string[] | null> {
    //? A duplicated access cookie reads as signed out until the page sweeps it; renewing would rotate on every request.
    const cookies = CookieJar.parse(request.headers.get("cookie"));
    const session = readSessionToken(cookies);
    if (session.duplicate) return null;
    const claims = SessionRenewal.#claimsOf(session.token);
    const due = SessionRenewal.#scopes.flatMap((scope) => {
      const refreshToken = readRefreshTokenCookie(request, scope);
      const renew = SessionRenewal.#renewers.get(scope);
      if (!refreshToken || !renew || SessionRenewal.#holds(claims, scope, now + refreshBeforeMs)) return [];
      return [{ scope, refreshToken, renew }];
    });
    if (!due.length) return null;

    let ip: string | null = null;
    try {
      ip = SignalContext.clientIpOf(request);
    } catch {
      //? A request whose address cannot be read must still renew its session.
    }
    const device = SigninClient.deviceOf(request.headers, ip);

    //? An expired token carries no identity, so each renewal hands the token it minted to the next one to carry.
    let jwt = session.token;
    let renewed = false;
    const outcomes: ScopeOutcome[] = [];
    for (const { scope, refreshToken, renew } of due) {
      try {
        //? Left by a page that went away before its own refresh was answered: this request is that attempt's next try.
        const attemptId = cookies.read(hostOnlyCookieKey(refreshAttemptKey(scope))).value;
        const next = await renew(refreshToken, jwt, device, attemptId);
        jwt = next.jwt;
        renewed = true;
        outcomes.push({ scope, refreshToken: next.refreshToken || undefined });
      } catch (error) {
        if (isFinalRefreshError(error)) outcomes.push({ scope, refreshToken: null });
        else
          SessionRenewal.#logger.warn(
            `Could not renew the ${scope} session: ${error instanceof Error ? error.message : String(error)}`,
          );
      }
    }
    const ended = new Set(outcomes.filter((outcome) => outcome.refreshToken === null).map((outcome) => outcome.scope));
    const keepsLive = SessionRenewal.#scopes.some(
      (scope) => !ended.has(scope) && SessionRenewal.#holds(claims, scope, now),
    );
    const access = renewed ? jwt : ended.size && !keepsLive ? null : undefined;
    const setCookies = outcomes.flatMap((outcome, idx) => {
      const attemptKey = hostOnlyCookieKey(refreshAttemptKey(outcome.scope));
      return [
        ...sessionSetCookies(outcome.scope, { refreshToken: outcome.refreshToken, jwt: idx ? undefined : access }),
        ...(cookies.read(attemptKey).value ? [expireCookie(attemptKey)] : []),
      ];
    });
    return setCookies.length ? setCookies : null;
  }

  static #claimsOf(jwt: string | undefined) {
    return jwt && isOwnAuthToken(jwt) ? decodeJwtPayload<SessionClaims>(jwt) : undefined;
  }

  static #holds(claims: SessionClaims | undefined, scope: RefreshKind, at: number) {
    const identity = scope === "user" ? claims?.self : claims?.me;
    return !!identity && !!claims?.exp && claims.exp * 1000 > at;
  }
}
