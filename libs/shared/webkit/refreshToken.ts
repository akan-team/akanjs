import {
  hostOnlyCookieKey,
  isFinalRefreshError,
  refreshAttemptKey,
  refreshBeforeMs,
  sessionCookieMaxAgeSec,
} from "@libs/shared/common";
import { randomString } from "@libs/util/common";
import { getEnv } from "akanjs/base";
import {
  clearStoredAuthToken,
  getAuthToken,
  getCookie,
  getSessionClaims,
  getStoredAuthToken,
  removeCookie,
  resetAuth,
  secretStorage,
  serverKeyOf,
  setAuth,
  setCookie,
} from "akanjs/client";
import { authTokenKey, decodeJwtPayload, Logger } from "akanjs/common";
import { SessionClock } from "./sessionClock";

type RefreshScope = "user" | "admin";
type RefreshCall = (
  refreshToken: string | null,
  attemptId: string,
) => Promise<{ jwt?: string | null; refreshToken?: string | null }>;

// A CSR client is cross-origin to the API, so the HttpOnly refresh cookie is neither kept nor sent: it holds the token
// the sign-in answer carries and hands it back in the refresh body instead.
const isCsrClient = () => {
  const env = getEnv();
  return env.side === "client" && env.renderMode === "csr";
};

interface RefreshSlot {
  token: string;
  attempt: string;
}

//? Named before anything is awaited, so what one server answers is kept as that server's, wherever the app is by then.
const slotOf = (scope: RefreshScope, origin?: string | null): RefreshSlot => ({
  token: serverKeyOf(`${scope}RefreshToken:${getEnv().appName}`, origin),
  attempt: isCsrClient() ? serverKeyOf(refreshAttemptKey(scope), origin) : hostOnlyCookieKey(refreshAttemptKey(scope)),
});

//? Kept outside the page: a phone may end the app, or drop the tab, while the answer is still on its way.
const openRefreshAttempt = async ({ attempt }: RefreshSlot) => {
  const open = isCsrClient() ? await secretStorage.getItem(attempt) : getCookie(attempt);
  if (open) return open;
  const attemptId = randomString(32);
  if (isCsrClient()) await secretStorage.setItem(attempt, attemptId);
  else setCookie(attempt, attemptId, { maxAge: sessionCookieMaxAgeSec });
  return attemptId;
};

const closeRefreshAttempt = async ({ attempt }: RefreshSlot) => {
  if (isCsrClient()) await secretStorage.removeItem(attempt);
  else removeCookie(attempt);
};

const keepRefreshToken = async (slot: RefreshSlot, refreshToken?: string | null) => {
  if (isCsrClient()) {
    if (refreshToken) await secretStorage.setItem(slot.token, refreshToken);
    else await secretStorage.removeItem(slot.token);
  }
  await closeRefreshAttempt(slot);
};

export const saveRefreshToken = async (scope: RefreshScope, refreshToken?: string | null) => {
  await keepRefreshToken(slotOf(scope), refreshToken);
};

export const dropRefreshTokens = async () => {
  for (const scope of ["user", "admin"] as const) await saveRefreshToken(scope, null);
};

//? The app keeps a session for each server it was on, and signing out of a team ends the home server's as well.
export const forgetHomeSession = async (scope: RefreshScope) => {
  if (!isCsrClient()) return;
  await clearStoredAuthToken(null);
  await keepRefreshToken(slotOf(scope, null), null);
};

export const loadRefreshToken = async (scope: RefreshScope): Promise<string | null> => {
  if (!isCsrClient()) return null;
  return (await secretStorage.getItem(slotOf(scope).token)) ?? null;
};

// `setAuth` writes a session cookie, which a phone drops whenever the OS ends the browser or home-screen app. Same name,
// path and flags as `setAuth`'s, so this replaces that cookie rather than adding a second one.
export const persistAuthCookie = () => {
  if (typeof document === "undefined" || isCsrClient() || window.location.protocol === "app:") return;
  //? The server holds this session in an HttpOnly cookie with its own Max-Age; a page write would only add a readable copy.
  if (getSessionClaims()) return;
  const jwt = getAuthToken();
  if (!jwt) return;
  // eslint-disable-next-line unicorn/no-document-cookie, akan/no-document-cookie -- setCookie takes no Max-Age; app:// pages returned above.
  document.cookie = `${authTokenKey()}=${jwt}; path=/; SameSite=lax; Secure; Max-Age=${sessionCookieMaxAgeSec}`;
};

export const sessionTokenOf = () => getAuthToken() ?? getSessionClaims();

const claimsOf = (scope: RefreshScope, jwt: string | null | undefined) => {
  if (!jwt) return null;
  try {
    const { iat, exp, self, me } = decodeJwtPayload<{ iat?: number; exp?: number; self?: unknown; me?: unknown }>(jwt);
    return exp && (scope === "user" ? self : me) ? { iat, exp } : null;
  } catch {
    return null;
  }
};

const isFresh = (scope: RefreshScope) => {
  const claims = claimsOf(scope, sessionTokenOf());
  if (!claims || SessionClock.isDoubted(claims.iat)) return false;
  return SessionClock.expiresAt(claims.exp, claims.iat) - Date.now() > refreshBeforeMs;
};

const isExpired = (scope: RefreshScope) => {
  const claims = claimsOf(scope, sessionTokenOf());
  return !!claims && !SessionClock.isLive(claims.exp, claims.iat);
};

const serverKey = () => serverKeyOf(getEnv().appName);

const pending = new Map<string, Promise<void>>();
const lastOf = new Map<string, Promise<void>>();

const inTurn = (server: string, run: () => Promise<void>): Promise<void> => {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  const locked = (): Promise<void> => (locks ? locks.request(`akan:refresh:${server}`, run) : run());
  const next = (lastOf.get(server) ?? Promise.resolve()).then(locked);
  lastOf.set(
    server,
    next.catch(() => undefined),
  );
  return next;
};

// The server rotates a refresh token on use and reads a second use as theft, ending every session. So one refresh runs
// at a time per server, across tabs as well (Web Locks), and a tab that waited checks whether another already refreshed.
//? Both scopes share the turn: past expiry, two refreshes sent together would each bring back its own identity alone.
export const refreshSession = (scope: RefreshScope, refresh: RefreshCall, { force = false } = {}): Promise<void> => {
  const server = serverKey();
  const turn = `${server}:${scope}`;
  const running = pending.get(turn);
  if (running) return running;
  const moved = () => serverKey() !== server;
  const run = async () => {
    if (moved() || (!force && isFresh(scope))) return;
    const slot = slotOf(scope);
    const held = sessionTokenOf();
    const refreshToken = await loadRefreshToken(scope);
    const attemptId = await openRefreshAttempt(slot);
    //? Security: a token of the server `setServerOrigin` left must reach neither the next one nor its session.
    if (moved()) return;
    const askedAt = Date.now();
    const accessToken = await refresh(refreshToken, attemptId).catch(async (error: unknown) => {
      if (isFinalRefreshError(error)) await closeRefreshAttempt(slot);
      throw error;
    });
    if (!moved()) {
      setAuth({ jwt: accessToken.jwt });
      const answered = sessionTokenOf();
      if (answered && answered !== held) SessionClock.measure(answered, askedAt);
      persistAuthCookie();
    }
    await keepRefreshToken(slot, accessToken.refreshToken);
  };
  const next = inTurn(server, run).finally(() => pending.delete(turn));
  pending.set(turn, next);
  return next;
};

export const renewExpiredSession = async (scope: RefreshScope, refresh: RefreshCall): Promise<void> => {
  if (getEnv().side !== "client") return;
  await SessionClock.ready();
  if (!isExpired(scope)) return;
  const server = serverKey();
  try {
    await refreshSession(scope, refresh);
  } catch (error) {
    if (!isFinalRefreshError(error))
      Logger.warn(`Could not renew the ${scope} session: ${error instanceof Error ? error.message : String(error)}`);
    else if (serverKey() === server) resetAuth({ sessionEnded: true });
  }
};

const homeward = new Map<RefreshScope, Promise<string | undefined>>();

const renewAtHome = async (scope: RefreshScope, refresh: RefreshCall) => {
  const slot = slotOf(scope, null);
  let renewed: string | undefined;
  await SessionClock.ready(null);
  await inTurn(serverKeyOf(getEnv().appName, null), async () => {
    const claims = claimsOf(scope, await getStoredAuthToken(null));
    if (!claims || SessionClock.isLive(claims.exp, claims.iat, null)) return;
    const askedAt = Date.now();
    try {
      const kept = (await secretStorage.getItem(slot.token)) ?? null;
      const answer = await refresh(kept, await openRefreshAttempt(slot));
      if (answer.jwt) SessionClock.measure(answer.jwt, askedAt, null);
      await keepRefreshToken(slot, answer.refreshToken);
      renewed = answer.jwt ?? undefined;
    } catch (error) {
      if (!isFinalRefreshError(error)) return Logger.warn(`Could not renew the home session: ${String(error)}`);
      await closeRefreshAttempt(slot);
      //? Dropped here, since a switch with `jwt: null` counts as the person signing out and erases what they had typed.
      await clearStoredAuthToken(null);
    }
  });
  return renewed;
};

//? Asked of the home server while the app still stands at a team's, so it never stands at home with a token refused
//? there: `undefined` when what is kept for home is to be used as it is.
export const renewedHomeToken = (scope: RefreshScope, refresh: RefreshCall) => {
  const running = homeward.get(scope);
  if (running) return running;
  const next = renewAtHome(scope, refresh).finally(() => homeward.delete(scope));
  homeward.set(scope, next);
  return next;
};
