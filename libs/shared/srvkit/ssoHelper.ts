import { hostOnlyCookieKey, sessionCookieMaxAgeSec } from "@libs/shared/common";
import { getEnv } from "akanjs/base";
import { authTokenKey, CookieJar, retiredAuthTokenKeys, SessionCookies } from "akanjs/common";
import { SessionCookie } from "akanjs/fetch";

import { SignupToken } from "./signupToken";
import { WebSession } from "./webSession";

export interface SsoCookie {
  signupToken?: string;
  ssoFor: "user" | "admin";
  signinRedirect: string;
  signupRedirect: string;
  adminRedirect?: string;
  errorRedirect?: string;
}

export interface AccessTokenResponse {
  jwt: string;
  refreshToken?: string;
  expiresAt?: unknown;
}

const headerSafeLocation = (redirect: string) => redirect.replace(/[^ -~]/gu, (char) => encodeURIComponent(char));

const userRefreshTokenLegacyKey = "userRefreshToken";
const adminRefreshTokenLegacyKey = "adminRefreshToken";
// A plain-http local server cannot keep a Secure cookie, so only local drops it.
const cookieAttrs = () => `Path=/; SameSite=Lax${getEnv().operationMode === "local" ? "" : "; Secure"}`;

export type RefreshKind = "user" | "admin";

const refreshTokenKeys = (kind: RefreshKind) => {
  const legacy = kind === "user" ? userRefreshTokenLegacyKey : adminRefreshTokenLegacyKey;
  const appScoped = `${legacy}:${getEnv().appName}`;
  const scoped = hostOnlyCookieKey(appScoped);
  return { scoped, retired: [legacy, appScoped].filter((key) => key !== scoped) };
};

export const userRefreshTokenKey = () => refreshTokenKeys("user").scoped;
export const adminRefreshTokenKey = () => refreshTokenKeys("admin").scoped;
SessionCookies.watch(userRefreshTokenKey);
SessionCookies.watch(adminRefreshTokenKey);

export const readRefreshTokenCookie = (req: Request, kind: RefreshKind) =>
  CookieJar.parse(req.headers.get("cookie")).read(refreshTokenKeys(kind).scoped).value || undefined;

export interface HeldRefreshTokens {
  user: string | null;
  admin: string | null;
}

export const heldRefreshTokens = (
  req: Request,
  userToken: string | null = null,
  adminToken: string | null = null,
): HeldRefreshTokens => ({
  user: userToken ?? readRefreshTokenCookie(req, "user") ?? null,
  admin: adminToken ?? readRefreshTokenCookie(req, "admin") ?? null,
});

export const ssoSessionCookies = (jwt: string, refreshToken: string, kind: RefreshKind): Record<string, string> => ({
  [authTokenKey()]: jwt,
  [refreshTokenKeys(kind).scoped]: refreshToken,
});

export const expireCookie = (key: string, httpOnly = false) =>
  `${key}=; ${cookieAttrs()}${httpOnly ? "; HttpOnly" : ""}; Max-Age=0`;

export const setHttpOnlyCookie = (key: string, value: string, maxAgeSec?: number) =>
  `${key}=${encodeURIComponent(value)}; ${cookieAttrs()}; HttpOnly${maxAgeSec ? `; Max-Age=${maxAgeSec}` : ""}`;

const refreshTokenSetCookies = (kind: RefreshKind, refreshToken: string | null) => {
  const { scoped, retired } = refreshTokenKeys(kind);
  return [
    refreshToken ? setHttpOnlyCookie(scoped, refreshToken, sessionCookieMaxAgeSec) : expireCookie(scoped, true),
    ...retired.map((key) => expireCookie(key, true)),
  ];
};

export interface SessionSetCookieParts {
  jwt?: string | null;
  refreshToken?: string | null;
}

export const sessionSetCookies = (kind: RefreshKind, { jwt, refreshToken }: SessionSetCookieParts): string[] => [
  ...(jwt === undefined
    ? []
    : jwt
      ? SessionCookie.issue(jwt, { maxAge: sessionCookieMaxAgeSec })
      : SessionCookie.expire()),
  ...(refreshToken === undefined ? [] : refreshTokenSetCookies(kind, refreshToken)),
];

const appendSetCookies = (headers: Headers, setCookies: string[]) => {
  for (const setCookie of setCookies) headers.append("Set-Cookie", setCookie);
};

export const makeSsoRedirectResponse = (
  redirect: string,
  cookie?: Record<string, string>,
  extraSetCookies: string[] = [],
) => {
  const headers = new Headers({
    Location: headerSafeLocation(redirect),
    "X-Redirect-Method": "replace",
    "Cache-Control": "no-store",
  });

  if (cookie) {
    for (const [key, value] of Object.entries(cookie)) {
      if (key === authTokenKey())
        appendSetCookies(headers, SessionCookie.issue(value, { maxAge: sessionCookieMaxAgeSec }));
      else headers.append("Set-Cookie", setHttpOnlyCookie(key, value, sessionCookieMaxAgeSec));
    }
    for (const key of retiredAuthTokenKeys()) headers.append("Set-Cookie", expireCookie(key));
    for (const kind of ["user", "admin"] as const)
      for (const key of refreshTokenKeys(kind).retired) headers.append("Set-Cookie", expireCookie(key, true));
  }
  for (const setCookie of extraSetCookies) headers.append("Set-Cookie", setCookie);

  return new Response(null, { status: 302, headers });
};

interface AccessTokenResponseOption {
  endsSignup?: boolean;
  // The request being answered. With `session.cookieOnly` on, an answer that names none carries no token in its body.
  req?: Request;
}

//* With `session.cookieOnly` on, a caller handed body tokens is set no session cookie: holding one would end them.
const makeTokenResponse = (
  accessToken: AccessTokenResponse,
  kind: RefreshKind,
  { endsSignup = false, req }: AccessTokenResponseOption,
) => {
  const headers = new Headers({ "Content-Type": "application/json" });
  const inBody = WebSession.handsTokensTo(req);
  if (!inBody || !WebSession.cookieOnly) {
    const { jwt, refreshToken } = accessToken;
    appendSetCookies(
      headers,
      sessionSetCookies(kind, { jwt: jwt || undefined, refreshToken: refreshToken || undefined }),
    );
  }
  if (endsSignup) headers.append("Set-Cookie", expireCookie(SignupToken.cookieKey(), true));
  //? The field stays, empty as in a sign-out answer: a client's return parser refuses an answer without it.
  const { refreshToken: _refreshToken, ...rest } = accessToken;
  return new Response(JSON.stringify(inBody ? accessToken : { ...rest, jwt: "" }), { headers });
};

const makeTokenEndResponse = (accessToken: AccessTokenResponse, kind: RefreshKind) => {
  const headers = new Headers({ "Content-Type": "application/json" });
  appendSetCookies(headers, sessionSetCookies(kind, { jwt: accessToken.jwt || null, refreshToken: null }));
  return new Response(JSON.stringify(accessToken), { headers });
};

export const makeAccessTokenResponse = (accessToken: AccessTokenResponse, option: AccessTokenResponseOption = {}) =>
  makeTokenResponse(accessToken, "user", option);

//? Both refresh cookies: a page load renews the session of whichever one is left.
export const makeSignoutResponse = (accessToken: AccessTokenResponse) => {
  const response = makeTokenEndResponse(accessToken, "user");
  appendSetCookies(response.headers, sessionSetCookies("admin", { refreshToken: null }));
  return response;
};

export const makeAdminAccessTokenResponse = (
  accessToken: AccessTokenResponse,
  option: AccessTokenResponseOption = {},
) => makeTokenResponse(accessToken, "admin", option);

interface SsoSigninAnswer {
  jwt?: string | null;
  refreshToken?: string | null;
}

export const makeSsoSigninResponse = <Signin extends SsoSigninAnswer>(signin: Signin, req: Request) => {
  if (!signin.jwt || WebSession.handsTokensTo(req)) return signin;
  return makeTokenResponse({ ...signin, jwt: signin.jwt, refreshToken: signin.refreshToken ?? undefined }, "user", {
    req,
  });
};

export const makeAdminSignoutResponse = (accessToken: AccessTokenResponse) =>
  makeTokenEndResponse(accessToken, "admin");

//* The admin session ended alone: what the caller's user session is answered with drops the admin refresh cookie too.
export const makeAdminSessionEndResponse = (survivor: AccessTokenResponse, option: AccessTokenResponseOption = {}) => {
  if (!survivor.jwt) return makeAdminSignoutResponse(survivor);
  const response = makeTokenResponse(survivor, "user", option);
  appendSetCookies(response.headers, sessionSetCookies("admin", { refreshToken: null }));
  return response;
};

export const makeSignupTicketResponse = (ticket: { signupToken: string }) => {
  const headers = new Headers({ "Content-Type": "application/json" });
  headers.append("Set-Cookie", setHttpOnlyCookie(SignupToken.cookieKey(), ticket.signupToken, SignupToken.seconds));
  return new Response(JSON.stringify(ticket), { headers });
};
