import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as base from "akanjs/base";
import { legacyAuthTokenKey } from "./authCookie";
import { CookieJar } from "./cookieJar";

Object.assign(process.env, {
  AKAN_PUBLIC_APP_NAME: "alpha",
  AKAN_PUBLIC_REPO_NAME: "akanjs",
  AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
  AKAN_PUBLIC_ENV: "debug",
  AKAN_PUBLIC_OPERATION_MODE: "cloud",
});

const { authTokenKey, isOwnAuthToken, readSessionToken, retiredAuthTokenKeys } = await import("./authToken");

const makeJwt = (payload: Record<string, unknown>) =>
  `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;

const ownJwt = makeJwt({ appName: "alpha", environment: "debug", userId: "u1" });
const neighbourJwt = makeJwt({ appName: "beta", environment: "debug", userId: "u2" });
const otherEnvJwt = makeJwt({ appName: "alpha", environment: "main", userId: "u3" });

const key = "__Host-jwt:alpha";

const runLocal = () => {
  const env = base.getEnv();
  return spyOn(base, "getEnv").mockReturnValue({ ...env, operationMode: "local" });
};

afterEach(() => {
  (base.getEnv as unknown as { mockRestore?: () => void }).mockRestore?.();
});

describe("authTokenKey", () => {
  test("scopes the key to this app and holds it to this host outside local", () => {
    expect(base.getEnv().operationMode).toBe("cloud");
    expect(authTokenKey()).toBe(key);
    expect(legacyAuthTokenKey).toBe("jwt");
  });

  test("drops `__Host-` on a local server, which plain http cannot give the Secure it needs", () => {
    runLocal();
    expect(authTokenKey()).toBe("jwt:alpha");
  });
});

describe("a page whose server runs in another mode than its build has it", () => {
  const page = globalThis as { __AKAN_HOST_COOKIES__?: unknown };
  afterEach(() => {
    delete page.__AKAN_HOST_COOKIES__;
  });

  test("goes by the name its server said it gives the session cookie", () => {
    runLocal();
    page.__AKAN_HOST_COOKIES__ = true;
    expect(authTokenKey()).toBe(key);
    expect(retiredAuthTokenKeys()).toEqual(["jwt", "jwt:alpha"]);
  });

  test("goes by the plain name where a server in the mode `local` serves a build for another environment", () => {
    page.__AKAN_HOST_COOKIES__ = false;
    expect(authTokenKey()).toBe("jwt:alpha");
  });

  //? Security: an element with this id is the same property of `window`.
  test("takes nothing but that word for it", () => {
    runLocal();
    page.__AKAN_HOST_COOKIES__ = { id: "__AKAN_HOST_COOKIES__" };
    expect(authTokenKey()).toBe("jwt:alpha");
  });
});

describe("retiredAuthTokenKeys", () => {
  test("names every earlier spelling of the session cookie, never the current one", () => {
    expect(retiredAuthTokenKeys()).toEqual(["jwt", "jwt:alpha"]);
    runLocal();
    expect(retiredAuthTokenKeys()).toEqual(["jwt"]);
  });
});

describe("isOwnAuthToken", () => {
  test("accepts only this app and environment", () => {
    expect(isOwnAuthToken(ownJwt)).toBe(true);
    expect(isOwnAuthToken(neighbourJwt)).toBe(false);
    expect(isOwnAuthToken(otherEnvJwt)).toBe(false);
  });

  test("treats an undecodable token as not ours instead of throwing", () => {
    expect(isOwnAuthToken("not-a-jwt")).toBe(false);
  });
});

describe("readSessionToken", () => {
  test("reads nothing from a jar without the scoped key", () => {
    expect(readSessionToken(CookieJar.parse(""))).toEqual({});
    expect(readSessionToken(CookieJar.parse("theme=dark; __Host-jwt:beta=x"))).toEqual({});
  });

  test("reads the one scoped cookie", () => {
    expect(readSessionToken(CookieJar.parse(`theme=dark; ${key}=${ownJwt}`))).toEqual({ token: ownJwt });
  });

  test("reads no token from a duplicated scoped cookie, in either order", () => {
    const duplicate = { name: key, count: 2 };
    expect(readSessionToken(CookieJar.parse(`${key}=${ownJwt}; ${key}=${neighbourJwt}`))).toEqual({ duplicate });
    expect(readSessionToken(CookieJar.parse(`${key}=${neighbourJwt}; ${key}=${ownJwt}`))).toEqual({ duplicate });
    expect(readSessionToken(CookieJar.parse(`${key}=a; ${key}=a; ${key}=a`))).toEqual({
      duplicate: { name: key, count: 3 },
    });
  });

  test("never reads a retired key, alone or beside the current one", () => {
    expect(readSessionToken(CookieJar.parse(`jwt=${ownJwt}`))).toEqual({});
    expect(readSessionToken(CookieJar.parse(`jwt:alpha=${ownJwt}`))).toEqual({});
    expect(readSessionToken(CookieJar.parse(`jwt=${neighbourJwt}; jwt:alpha=x; ${key}=${ownJwt}`))).toEqual({
      token: ownJwt,
    });
  });
});
