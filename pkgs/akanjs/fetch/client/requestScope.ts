import { getEnv, getWsPrefix } from "akanjs/base";
import { CookieJar, type RetryPolicy, trimTrailingSlashes } from "akanjs/common";
import { TraceContext } from "../../common/TraceContext";
import { SessionCookie } from "../sessionCookie";
import { LiveReads } from "./liveReads";

// A solo process has no gateway to answer a dead upstream with a 504, and a severed connection answers nothing at all.
export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_TRY_TIMEOUT_MS = 15_000;

export const makeRequestQueryCacheKey = (
  origin: string,
  url: string,
  headers: Record<string, string>,
  budget: { timeout?: number | false; retry: RetryPolicy | false },
): string => {
  return JSON.stringify({
    method: "GET",
    origin,
    url,
    headers: Object.entries(headers).sort(([a], [b]) => a.localeCompare(b)),
    timeout: budget.timeout ?? DEFAULT_TIMEOUT_MS,
    retry: JSON.stringify(
      budget.retry,
      Object.keys(budget.retry).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
  });
};
export const deepCopy = <T>(value: T): T => {
  if (value === null || typeof value !== "object") return value;
  const copy = typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value));
  return LiveReads.carry(value, copy as T);
};
export const normalizeOrigin = (origin: string) => {
  return trimTrailingSlashes(origin);
};
export const sameOrigin = (a: string, b: string) => {
  return normalizeOrigin(a) === normalizeOrigin(b);
};
//? Whether every server runs this call once under its Idempotency-Key. For a caller it cannot name, 4.0.0 runs each
//? repeat, and a page may reach one during a deploy. A page whose session is an HttpOnly cookie sends no token, and
//? holds the cookie's readable twin.
export const namesCaller = ({ Authorization }: Record<string, string>, toOwnOrigin: boolean): boolean => {
  if (Authorization) return true;
  if (!toOwnOrigin || typeof document === "undefined") return false;
  try {
    return CookieJar.parse(document.cookie).has(SessionCookie.claimsKey());
  } catch {
    // A standalone client runs without Akan public env, so no cookie of its page is an Akan session.
    return false;
  }
};
export const makeWsUri = (origin: string) => {
  return `${origin.replace("http://", "ws://").replace("https://", "wss://")}${getWsPrefix()}`;
};
export const originFromEnv = () => {
  try {
    return getEnv().serverHttpUri;
  } catch {
    return "";
  }
};

//? Whether a call there reaches this very server over loopback, and passes no proxy or other machine on its way.
const isSelfOrigin = (origin: string) =>
  /^https?:\/\/(localhost|127\.[\d.]+|\[::1\])(?=[:/]|$)/.test(origin) && sameOrigin(origin, originFromEnv());
export const ownCallHeaders = (origin: string | undefined): Record<string, string> => {
  const mark = origin && isSelfOrigin(origin) ? TraceContext.ownCall() : undefined;
  return mark ? { [TraceContext.ownCallHeader]: mark } : {};
};

//? `HostContext.tokenHeader` and `valueHeader`, spelled out so a browser bundle never loads the `akanjs/signal` barrel.
const HOST_TOKEN_HEADER = "x-akan-host-token";
const HOST_CONTEXT_HEADER = "x-akan-host-context";

// Security: a call made while rendering arrives over loopback, a trusted hop, so all it sends is believed. The page's
// forwarded host and scheme may pass because the router drops them unless a trusted hop sent them; `host` is the person's.
//? Security: the host token is the host's secret, so it goes only where this goes, to this app's own server.
export const forwardedVisitorHeaders = (page: Pick<Map<string, string>, "get">): Record<string, string> => {
  const first = (name: string) => page.get(name)?.split(",")[0]?.trim() || null;
  const clientIp = page.get("x-real-ip");
  const host = first("x-forwarded-host") ?? first("host");
  const proto = first("x-forwarded-proto");
  const hostToken = page.get(HOST_TOKEN_HEADER);
  const hostContext = page.get(HOST_CONTEXT_HEADER);
  return {
    ...(clientIp ? { "x-real-ip": clientIp } : {}),
    ...(host ? { "x-forwarded-host": host } : {}),
    ...(proto ? { "x-forwarded-proto": proto } : {}),
    ...(hostToken && hostContext ? { [HOST_TOKEN_HEADER]: hostToken, [HOST_CONTEXT_HEADER]: hostContext } : {}),
  };
};
