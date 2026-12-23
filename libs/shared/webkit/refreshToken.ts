import {
  hostOnlyCookieKey,
  isFinalRefreshError,
  refreshAttemptKey,
  sessionCookieMaxAgeSec,
} from "@libs/shared/common";
import { randomString } from "@libs/util/common";
import { getEnv } from "akanjs/base";
import {
  getAuthToken,
  getCookie,
  getSessionClaims,
  removeCookie,
  secretStorage,
  serverKeyOf,
  setAuth,
  setCookie,
} from "akanjs/client";
import { authTokenKey, decodeJwtPayload } from "akanjs/common";
import { SessionClock } from "./sessionClock";

type RefreshScope = "user" | "admin";
type RefreshCall = (
  refreshToken: string | null,
  attemptId: string,
) => Promise<{ jwt?: string | null; refreshToken?: string | null }>;

export const refreshBeforeMs = 2 * 60 * 1000;

// A CSR client is cross-origin to the API, so the HttpOnly refresh cookie is neither kept nor sent: it holds the token
// the sign-in answer carries and hands it back in the refresh body instead.
const isCsrClient = () => {
  const env = getEnv();
  return env.side === "client" && env.renderMode === "csr";
};

const refreshTokenKey = (scope: RefreshScope) => serverKeyOf(`${scope}RefreshToken:${getEnv().appName}`);

//? Kept outside the page: a phone may end the app, or drop the tab, while the answer is still on its way.
const openRefreshAttempt = async (scope: RefreshScope) => {
  const [storedKey, cookieKey] = [serverKeyOf(refreshAttemptKey(scope)), hostOnlyCookieKey(refreshAttemptKey(scope))];
  const open = isCsrClient() ? await secretStorage.getItem(storedKey) : getCookie(cookieKey);
  if (open) return open;
  const attemptId = randomString(32);
  if (isCsrClient()) await secretStorage.setItem(storedKey, attemptId);
  else setCookie(cookieKey, attemptId, { maxAge: sessionCookieMaxAgeSec });
  return attemptId;
};

const closeRefreshAttempt = async (scope: RefreshScope) => {
  if (isCsrClient()) await secretStorage.removeItem(serverKeyOf(refreshAttemptKey(scope)));
  else removeCookie(hostOnlyCookieKey(refreshAttemptKey(scope)));
};

export const saveRefreshToken = async (scope: RefreshScope, refreshToken?: string | null) => {
  if (isCsrClient()) {
    if (refreshToken) await secretStorage.setItem(refreshTokenKey(scope), refreshToken);
    else await secretStorage.removeItem(refreshTokenKey(scope));
  }
  await closeRefreshAttempt(scope);
};

export const loadRefreshToken = async (scope: RefreshScope): Promise<string | null> => {
  if (!isCsrClient()) return null;
  return (await secretStorage.getItem(refreshTokenKey(scope))) ?? null;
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

const isFresh = (scope: RefreshScope) => {
  const jwt = sessionTokenOf();
  if (!jwt) return false;
  try {
    const payload = decodeJwtPayload<{ iat?: number; exp?: number; self?: unknown; me?: unknown }>(jwt);
    const hasScope = scope === "user" ? !!payload.self : !!payload.me;
    if (!hasScope || !payload.exp || SessionClock.isDoubted(payload.iat)) return false;
    return SessionClock.expiresAt(payload.exp, payload.iat) - Date.now() > refreshBeforeMs;
  } catch {
    return false;
  }
};

const pending = new Map<RefreshScope, Promise<void>>();
let lastRefresh: Promise<void> = Promise.resolve();

// The server rotates a refresh token on use and reads a second use as theft, ending every session. So one refresh runs
// at a time, across tabs as well (Web Locks), and a tab that waited checks whether another already refreshed.
//? Both scopes share the turn: past expiry, two refreshes sent together would each bring back its own identity alone.
export const refreshSession = (scope: RefreshScope, refresh: RefreshCall, { force = false } = {}): Promise<void> => {
  const running = pending.get(scope);
  if (running) return running;
  const run = async () => {
    if (!force && isFresh(scope)) return;
    const server = getEnv().serverHttpUri;
    //? Security: a token for the server `setServerOrigin` left must reach neither the next one nor its session.
    const moved = () => getEnv().serverHttpUri !== server;
    const held = sessionTokenOf();
    const refreshToken = await loadRefreshToken(scope);
    if (moved()) return;
    const attemptId = await openRefreshAttempt(scope);
    if (moved()) return;
    const askedAt = Date.now();
    const accessToken = await refresh(refreshToken, attemptId).catch(async (error: unknown) => {
      if (isFinalRefreshError(error) && !moved()) await closeRefreshAttempt(scope);
      throw error;
    });
    if (moved()) return;
    setAuth({ jwt: accessToken.jwt });
    const answered = sessionTokenOf();
    if (answered && answered !== held) SessionClock.measure(answered, askedAt);
    persistAuthCookie();
    await saveRefreshToken(scope, accessToken.refreshToken);
  };
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  const locked = (): Promise<void> => (locks ? locks.request(`akan:refresh:${getEnv().appName}`, run) : run());
  const next = lastRefresh.then(locked).finally(() => pending.delete(scope));
  lastRefresh = next.catch(() => undefined);
  pending.set(scope, next);
  return next;
};
