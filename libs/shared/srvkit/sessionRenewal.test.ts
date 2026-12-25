import { afterEach, describe, expect, mock, test } from "bun:test";
import { hostOnlyCookieKey, refreshAttemptKey } from "@libs/shared/common";
import { jwtSign } from "@libs/util/srvkit";
import { dayjs, getEnv } from "akanjs/base";
import { authTokenKey } from "akanjs/common";
import { SessionCookie } from "akanjs/fetch";
import { SignalContext } from "akanjs/signal";
import { SessionRenewal, type SessionRenewer } from "./sessionRenewal";
import { adminRefreshTokenKey, userRefreshTokenKey } from "./ssoHelper";

process.env.AKAN_PUBLIC_APP_NAME ??= "shared";
process.env.AKAN_PUBLIC_REPO_NAME ??= "akanjs";
process.env.AKAN_PUBLIC_SERVE_DOMAIN ??= "localhost";

const tokenOf = async (identity: { self?: object; me?: object }, expiresAt = dayjs().add(1, "hour")) => {
  const { appName, environment } = getEnv();
  return await jwtSign({ appName, environment, tokenType: "access", ...identity }, "session-renewal-test", {
    expiresAt,
  });
};
const expiredAt = () => dayjs().subtract(1, "minute");
const requestWith = (cookies: Record<string, string>) => {
  const cookie = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  return new Request("https://app.example.com/org", cookie ? { headers: { cookie } } : {});
};
const setsTo = (lines: string[] | null, name: string) =>
  lines
    ?.find((line) => line.startsWith(`${name}=`) && !line.includes("Max-Age=0"))
    ?.split(";")[0]
    ?.slice(name.length + 1);
const expires = (lines: string[] | null, name: string) =>
  !!lines?.some((line) => line.startsWith(`${name}=;`) && line.includes("Max-Age=0"));
const renewerOf = (jwt: string, refreshToken: string) => mock<SessionRenewer>(async () => ({ jwt, refreshToken }));

describe("SessionRenewal", () => {
  afterEach(() => {
    SessionRenewal.use("user", null);
    SessionRenewal.use("admin", null);
  });

  test("a token outside the margin needs nothing, and nothing is renewed", async () => {
    const renew = renewerOf("unused", "unused");
    SessionRenewal.use("user", renew);
    const jwt = await tokenOf({ self: { id: "u1" } });
    expect(
      await SessionRenewal.setCookiesFor(requestWith({ [authTokenKey()]: jwt, [userRefreshTokenKey()]: "r1" })),
    ).toBeNull();
    expect(renew).not.toHaveBeenCalled();
  });

  test("an expired user token is renewed into the endpoint's cookie lines", async () => {
    const renewed = await tokenOf({ self: { id: "u1" } });
    const renew = renewerOf(renewed, "r2");
    SessionRenewal.use("user", renew);
    const jwt = await tokenOf({ self: { id: "u1" } }, expiredAt());
    const lines = await SessionRenewal.setCookiesFor(
      requestWith({ [authTokenKey()]: jwt, [userRefreshTokenKey()]: "r1" }),
    );
    expect(renew).toHaveBeenCalledWith(
      "r1",
      jwt,
      { kind: "browser", userAgent: undefined, network: undefined },
      undefined,
    );
    expect(setsTo(lines, authTokenKey())).toBe(renewed);
    expect(setsTo(lines, SessionCookie.claimsKey())).toBeTruthy();
    expect(setsTo(lines, userRefreshTokenKey())).toBe("r2");
    expect(setsTo(lines, adminRefreshTokenKey())).toBeUndefined();
  });

  test("a token inside the two-minute margin is renewed", async () => {
    SessionRenewal.use("user", renewerOf(await tokenOf({ self: { id: "u1" } }), "r2"));
    const jwt = await tokenOf({ self: { id: "u1" } }, dayjs().add(1, "minute"));
    const lines = await SessionRenewal.setCookiesFor(
      requestWith({ [authTokenKey()]: jwt, [userRefreshTokenKey()]: "r1" }),
    );
    expect(setsTo(lines, userRefreshTokenKey())).toBe("r2");
  });

  test("user and admin both renew, user first, and the admin renewal carries the user's new token", async () => {
    const userJwt = await tokenOf({ self: { id: "u1" } });
    const bothJwt = await tokenOf({ self: { id: "u1" }, me: { id: "a1" } });
    const renewUser = renewerOf(userJwt, "ru2");
    const renewAdmin = renewerOf(bothJwt, "ra2");
    SessionRenewal.use("admin", renewAdmin);
    SessionRenewal.use("user", renewUser);
    const jwt = await tokenOf({ self: { id: "u1" }, me: { id: "a1" } }, expiredAt());
    const lines = await SessionRenewal.setCookiesFor(
      requestWith({ [authTokenKey()]: jwt, [userRefreshTokenKey()]: "ru1", [adminRefreshTokenKey()]: "ra1" }),
    );
    expect(renewUser).toHaveBeenCalledWith(
      "ru1",
      jwt,
      { kind: "browser", userAgent: undefined, network: undefined },
      undefined,
    );
    expect(renewAdmin).toHaveBeenCalledWith(
      "ra1",
      userJwt,
      {
        kind: "browser",
        userAgent: undefined,
        network: undefined,
      },
      undefined,
    );
    expect(setsTo(lines, authTokenKey())).toBe(bothJwt);
    expect(lines?.filter((line) => line.startsWith(`${authTokenKey()}=`))).toHaveLength(1);
    expect(setsTo(lines, userRefreshTokenKey())).toBe("ru2");
    expect(setsTo(lines, adminRefreshTokenKey())).toBe("ra2");
  });

  test("a final error expires that scope's refresh cookie, and the dead access token with it", async () => {
    SessionRenewal.use(
      "user",
      mock<SessionRenewer>(async () => {
        throw new Error("shared.error.revokedRefreshToken");
      }),
    );
    const jwt = await tokenOf({ self: { id: "u1" } }, expiredAt());
    const lines = await SessionRenewal.setCookiesFor(
      requestWith({ [authTokenKey()]: jwt, [userRefreshTokenKey()]: "r1" }),
    );
    expect(expires(lines, userRefreshTokenKey())).toBe(true);
    expect(expires(lines, authTokenKey())).toBe(true);
    expect(expires(lines, SessionCookie.claimsKey())).toBe(true);
  });

  test("a final admin error leaves the access token a live user identity still holds", async () => {
    SessionRenewal.use(
      "admin",
      mock<SessionRenewer>(async () => {
        throw new Error("shared.error.expiredRefreshToken");
      }),
    );
    const jwt = await tokenOf({ self: { id: "u1" } });
    const lines = await SessionRenewal.setCookiesFor(
      requestWith({ [authTokenKey()]: jwt, [adminRefreshTokenKey()]: "ra1" }),
    );
    expect(expires(lines, adminRefreshTokenKey())).toBe(true);
    expect(lines?.some((line) => line.startsWith(`${authTokenKey()}=`))).toBe(false);
  });

  test("a transient error answers nothing, so the next request tries again", async () => {
    SessionRenewal.use(
      "user",
      mock<SessionRenewer>(async () => {
        throw new Error("cache unreachable");
      }),
    );
    const jwt = await tokenOf({ self: { id: "u1" } }, expiredAt());
    expect(
      await SessionRenewal.setCookiesFor(requestWith({ [authTokenKey()]: jwt, [userRefreshTokenKey()]: "r1" })),
    ).toBeNull();
  });

  test("no cookie, or no refresh cookie, needs nothing", async () => {
    const renew = renewerOf("unused", "unused");
    SessionRenewal.use("user", renew);
    expect(await SessionRenewal.setCookiesFor(requestWith({}))).toBeNull();
    const jwt = await tokenOf({ self: { id: "u1" } }, expiredAt());
    expect(await SessionRenewal.setCookiesFor(requestWith({ [authTokenKey()]: jwt }))).toBeNull();
    expect(renew).not.toHaveBeenCalled();
  });

  test("a refresh cookie with no access cookie renews the session", async () => {
    const renewed = await tokenOf({ self: { id: "u1" } });
    const renew = renewerOf(renewed, "r2");
    SessionRenewal.use("user", renew);
    const lines = await SessionRenewal.setCookiesFor(requestWith({ [userRefreshTokenKey()]: "r1" }));
    expect(renew).toHaveBeenCalledWith(
      "r1",
      undefined,
      { kind: "browser", userAgent: undefined, network: undefined },
      undefined,
    );
    expect(setsTo(lines, authTokenKey())).toBe(renewed);
  });

  test("forwards the caller network and user-agent from the page request to the renewer", async () => {
    const renewed = await tokenOf({ self: { id: "u1" } });
    const renew = renewerOf(renewed, "r2");
    SessionRenewal.use("user", renew);
    const jwt = await tokenOf({ self: { id: "u1" } }, expiredAt());
    const userAgent = "Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile Safari/537.36";
    const request = new Request("https://app.example.com/org", {
      headers: {
        cookie: `${authTokenKey()}=${jwt}; ${userRefreshTokenKey()}=r1`,
        "user-agent": userAgent,
      },
    });
    const clientIpSpy = SignalContext.clientIpOf;
    SignalContext.clientIpOf = () => "203.0.113.88";
    try {
      await SessionRenewal.setCookiesFor(request);
    } finally {
      SignalContext.clientIpOf = clientIpSpy;
    }
    expect(renew).toHaveBeenCalledWith(
      "r1",
      jwt,
      {
        kind: "browser",
        userAgent,
        network: "203.0.113.0/24",
      },
      undefined,
    );
  });

  test("a duplicated access cookie is left for the page to sweep", async () => {
    const renew = renewerOf("unused", "unused");
    SessionRenewal.use("user", renew);
    const jwt = await tokenOf({ self: { id: "u1" } }, expiredAt());
    const request = new Request("https://app.example.com/org", {
      headers: { cookie: `${authTokenKey()}=${jwt}; ${authTokenKey()}=planted; ${userRefreshTokenKey()}=r1` },
    });
    expect(await SessionRenewal.setCookiesFor(request)).toBeNull();
    expect(renew).not.toHaveBeenCalled();
  });

  test("a page load after a dropped tab continues that tab's attempt, and ends it once renewed", async () => {
    const renew = renewerOf(await tokenOf({ self: { id: "u1" } }), "r2");
    SessionRenewal.use("user", renew);
    const attemptKey = hostOnlyCookieKey(refreshAttemptKey("user"));
    const lines = await SessionRenewal.setCookiesFor(
      requestWith({ [userRefreshTokenKey()]: "r1", [attemptKey]: "tab-attempt" }),
    );
    expect(renew.mock.calls[0]?.[3]).toBe("tab-attempt");
    expect(setsTo(lines, userRefreshTokenKey())).toBe("r2");
    expect(expires(lines, attemptKey)).toBe(true);
    const plain = await SessionRenewal.setCookiesFor(requestWith({ [userRefreshTokenKey()]: "r1" }));
    expect(renew.mock.calls[1]?.[3]).toBeUndefined();
    expect(plain?.some((line) => line.includes("RefreshAttempt"))).toBe(false);
  });

  test("a renewal that failed on the way leaves the attempt open", async () => {
    SessionRenewal.use(
      "user",
      mock<SessionRenewer>(async () => {
        throw new Error("network down");
      }),
    );
    const attemptKey = hostOnlyCookieKey(refreshAttemptKey("user"));
    expect(
      await SessionRenewal.setCookiesFor(requestWith({ [userRefreshTokenKey()]: "r1", [attemptKey]: "tab-attempt" })),
    ).toBeNull();
  });
});
