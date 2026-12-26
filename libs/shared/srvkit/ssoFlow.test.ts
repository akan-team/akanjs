import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as base from "akanjs/base";
import { AppHosts, Logger } from "akanjs/common";
import { OAuthPkce } from "akanjs/server";
import { SignalContext } from "akanjs/signal";

import { setMemberPolicy } from "./memberPolicy";
import type { NativeSsoStart } from "./nativeSso";
import { SsoFlow, type SsoFlowService } from "./ssoFlow";
import { SsoProvider } from "./ssoProvider";

process.env.AKAN_PUBLIC_APP_NAME ??= "shared";
process.env.AKAN_PUBLIC_REPO_NAME ??= "akanjs";
process.env.AKAN_PUBLIC_SERVE_DOMAIN ??= "localhost";

const origin = "https://app.example.com";
const stateCookie = "__Host-ssoState";
const proxied = { "x-forwarded-proto": "https", "x-forwarded-host": "office.akanjs.com" };
const ann = { accountId: "ann@example.com", nickname: "Ann" };
SsoProvider.configure({ google: { clientID: "google-client", clientSecret: "google-secret" } });

const serviceOf = (overrides: Partial<SsoFlowService> = {}): SsoFlowService => ({
  startNativeSso: async () => "native-state",
  takeNativeSso: async () => null,
  handOffNativeSso: async () => ({ code: "native-code" }),
  handleSsoCallback: async () => ({ cookie: { session: "jwt" }, redirect: "/home" }),
  ...overrides,
});

const requestOf = (url: string, cookie = "", headers: Record<string, string> = {}) =>
  new Request(url, { headers: cookie ? { ...headers, cookie } : headers }) as unknown as Bun.BunRequest;
const locationOf = (response: Response) => new URL(response.headers.get("location") ?? "", origin);
const redirectUriOf = (response: Response) => locationOf(response).searchParams.get("redirect_uri");

describe("SsoFlow", () => {
  AppHosts.declare(["app.example.com"]);

  beforeEach(() => {
    spyOn(base, "getEnv").mockReturnValue({ ...base.getEnv(), operationMode: "cloud" });
  });

  afterEach(() => {
    mock.restore();
    SignalContext.setHttpPeerResolver(null);
  });

  test("a web start binds a fresh state to the browser with an HttpOnly cookie", async () => {
    const response = await SsoFlow.start("google", requestOf(`${origin}/api/user/google`), serviceOf());
    const state = locationOf(response).searchParams.get("state");
    expect(state).toBeTruthy();
    const setCookie = response.headers.getSetCookie().find((cookie) => cookie.startsWith(`${stateCookie}=`));
    expect(setCookie).toContain(`${stateCookie}=${state}`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).not.toContain("Domain=");
  });

  test("the provider's redirect_uri is the request's own origin, never the ssoOrigin cookie", async () => {
    const response = await SsoFlow.start(
      "google",
      requestOf(`${origin}/api/user/google`, "ssoOrigin=https://attacker.example"),
      serviceOf(),
    );
    expect(redirectUriOf(response)).toBe(`${origin}/api/user/google/callback`);
  });

  test("a provider the app keeps members off is refused before anyone travels to it, and an operator still goes", async () => {
    setMemberPolicy({ canSso: (ssoType) => ssoType !== "google" });
    const startWith = async (cookie: string) =>
      locationOf(await SsoFlow.start("google", requestOf(`${origin}/api/user/google`, cookie), serviceOf()));
    try {
      const refused = await startWith("errorRedirect=/signin");
      expect(refused.pathname).toBe("/signin");
      expect(refused.searchParams.get("error")).toBe("user.error.memberSsoNotAllowed");
      expect((await startWith("ssoFor=admin")).hostname).toBe("accounts.google.com");
    } finally {
      setMemberPolicy({});
    }
    expect((await startWith("")).hostname).toBe("accounts.google.com");
  });

  test("a start on a host the app does not declare is refused, web or native", async () => {
    const challenge = OAuthPkce.challengeOf("v".repeat(64));
    let isNativeStarted = false;
    const service = serviceOf({
      startNativeSso: async () => {
        isNativeStarted = true;
        return "native-state";
      },
    });
    for (const url of [
      "https://evil.example/api/user/google",
      `https://evil.example/api/user/google?callbackScheme=koyo&codeChallenge=${challenge}&state=abc`,
    ])
      await expect(SsoFlow.start("google", requestOf(url), service)).rejects.toThrow("shared.error.invalidSsoOrigin");
    expect(isNativeStarted).toBe(false);
  });

  test("every configured host counts as the app's own", async () => {
    const response = await SsoFlow.start(
      "google",
      requestOf("https://www.login.example.com/api/user/google"),
      serviceOf({ hosts: ["login.example.com", "www.login.example.com"] }),
    );
    expect(redirectUriOf(response)).toBe("https://www.login.example.com/api/user/google/callback");
  });

  test("the service's configured host counts as the app's own", async () => {
    const response = await SsoFlow.start(
      "google",
      requestOf("https://login.example.com/api/user/google"),
      serviceOf({ host: "login.example.com" }),
    );
    expect(redirectUriOf(response)).toBe("https://login.example.com/api/user/google/callback");
  });

  test("a native start hands the provider and the service the same validated origin", async () => {
    const challenge = OAuthPkce.challengeOf("v".repeat(64));
    let started: { origin: string } | undefined;
    const response = await SsoFlow.start(
      "google",
      requestOf(`${origin}/api/user/google?callbackScheme=koyo&codeChallenge=${challenge}&state=abc`),
      serviceOf({
        startNativeSso: async (_type, start) => {
          started = start;
          return "native-state";
        },
      }),
    );
    expect(started?.origin).toBe(origin);
    expect(redirectUriOf(response)).toBe(`${origin}/api/user/google/callback`);
  });

  test("a callback whose state is not this browser's never reaches the provider", async () => {
    const identify = spyOn(SsoProvider, "identify");
    const response = await SsoFlow.callback(
      "google",
      requestOf(
        `${origin}/api/user/google/callback?code=attacker&state=attacker`,
        `${stateCookie}=mine; errorRedirect=%2Ferror`,
      ),
      serviceOf(),
    );
    expect(identify).not.toHaveBeenCalled();
    expect(locationOf(response).pathname).toBe("/error");
    expect(locationOf(response).searchParams.get("error")).toBe("user.error.ssoStateMismatch");
  });

  test("a state cookie outside `__Host-`, or sent twice, is no state", async () => {
    const identify = spyOn(SsoProvider, "identify");
    for (const cookie of ["ssoState=mine", `${stateCookie}=mine; ${stateCookie}=mine`]) {
      const response = await SsoFlow.callback(
        "google",
        requestOf(`${origin}/api/user/google/callback?code=c&state=mine`, cookie),
        serviceOf(),
      );
      expect(locationOf(response).searchParams.get("error")).toBe("user.error.ssoStateMismatch");
    }
    expect(identify).not.toHaveBeenCalled();
  });

  test("a matching state signs in through the request's own origin and clears the state cookie", async () => {
    const identify = spyOn(SsoProvider, "identify").mockResolvedValue({
      accountId: "ann@example.com",
      nickname: "Ann",
    });
    let hints: unknown;
    const response = await SsoFlow.callback(
      "google",
      requestOf(
        `${origin}/api/user/google/callback?code=c&state=mine`,
        `${stateCookie}=mine; ssoOrigin=https://attacker.example; ssoFor=admin; adminRedirect=%2Fa; adminRedirect=%2Fb`,
      ),
      serviceOf({
        handleSsoCallback: async (_identity, _type, cookie) => {
          hints = cookie;
          return { cookie: { session: "jwt" }, redirect: "/home" };
        },
      }),
    );
    expect(identify).toHaveBeenCalledWith("google", "c", origin);
    expect(hints).toEqual({
      ssoFor: "admin",
      signupToken: undefined,
      signinRedirect: "",
      signupRedirect: "",
      adminRedirect: undefined,
      errorRedirect: undefined,
    });
    expect(locationOf(response).pathname).toBe("/home");
    expect(response.headers.getSetCookie().some((cookie) => cookie.startsWith(`${stateCookie}=;`))).toBe(true);
  });

  test("the sign-up token is read from its `__Host-` name only", async () => {
    spyOn(SsoProvider, "identify").mockResolvedValue({ accountId: "ann@example.com", nickname: "Ann" });
    const hintsFor = async (cookie: string) => {
      let signupToken: string | undefined;
      await SsoFlow.callback(
        "google",
        requestOf(`${origin}/api/user/google/callback?code=c&state=mine`, `${stateCookie}=mine; ${cookie}`),
        serviceOf({
          handleSsoCallback: async (_identity, _type, hints) => {
            signupToken = hints.signupToken;
            return { redirect: "/signup" };
          },
        }),
      );
      return signupToken;
    };
    expect(await hintsFor("__Host-signupToken=mine")).toBe("mine");
    expect(await hintsFor("signupToken=planted")).toBeUndefined();
    expect(await hintsFor("__Host-signupToken=mine; __Host-signupToken=planted")).toBeUndefined();
  });

  test("a callback on a host the app does not declare fails before the provider", async () => {
    const identify = spyOn(SsoProvider, "identify");
    const response = await SsoFlow.callback(
      "google",
      requestOf("https://evil.example/api/user/google/callback?code=c&state=mine", `${stateCookie}=mine`),
      serviceOf(),
    );
    expect(identify).not.toHaveBeenCalled();
    expect(locationOf(response).searchParams.get("error")).toBe("shared.error.invalidSsoOrigin");
  });

  test("an off-site error redirect falls back to this site, and the error is a key, not the provider's message", async () => {
    spyOn(SsoProvider, "identify").mockRejectedValue(new Error("upstream said something long"));
    const response = await SsoFlow.callback(
      "google",
      requestOf(
        `${origin}/api/user/google/callback?code=c&state=mine`,
        `${stateCookie}=mine; errorRedirect=%2F%2Fevil.example`,
      ),
      serviceOf(),
    );
    expect(locationOf(response).origin).toBe(origin);
    expect(locationOf(response).searchParams.get("error")).toBe("user.error.ssoProviderFailed");
  });

  test("a native start for a provider moved to the first host sends the provider there, a web start stays", async () => {
    const challenge = OAuthPkce.challengeOf("v".repeat(64));
    let started: { origin: string } | undefined;
    const service = serviceOf({
      hosts: ["login.example.com", "app.example.com"],
      nativeSsoOrigin: (type) => (type === "google" ? "https://login.example.com" : null),
      startNativeSso: async (_type, start) => {
        started = start;
        return "native-state";
      },
    });
    const native = `?callbackScheme=koyo&codeChallenge=${challenge}&state=abc`;
    const moved = await SsoFlow.start("google", requestOf(`${origin}/api/user/google${native}`), service);
    expect(started?.origin).toBe("https://login.example.com");
    expect(redirectUriOf(moved)).toBe("https://login.example.com/api/user/google/callback");
    const web = await SsoFlow.start("google", requestOf(`${origin}/api/user/google`), service);
    expect(redirectUriOf(web)).toBe(`${origin}/api/user/google/callback`);
    await expect(
      SsoFlow.start("google", requestOf(`https://evil.example/api/user/google${native}`), service),
    ).rejects.toThrow("shared.error.invalidSsoOrigin");
  });

  test("a failure of this server's own is in its log, while the page is still told only a key", async () => {
    spyOn(SsoProvider, "identify").mockResolvedValue(ann);
    const logged = spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    const response = await SsoFlow.callback(
      "google",
      requestOf(`${origin}/api/user/google/callback?code=c&state=mine`, `${stateCookie}=mine`),
      serviceOf({
        handleSsoCallback: async () => {
          throw new Error("Connection terminated unexpectedly");
        },
      }),
    );
    expect(locationOf(response).searchParams.get("error")).toBe("user.error.ssoProviderFailed");
    expect(logged.mock.calls.map(([line]) => String(line))).toEqual([
      "google sign-in failed on this server, not at the provider: Connection terminated unexpectedly",
    ]);
  });

  test("behind a trusted proxy the callback redeems the code with the redirect_uri its start sent", async () => {
    AppHosts.declare(["office.akanjs.com"]);
    SignalContext.setHttpPeerResolver(() => null);
    const planted = "ssoOrigin=https://evil.tunnel.akanjs.com";
    const start = await SsoFlow.start(
      "google",
      requestOf("http://akan-child/api/user/google", planted, proxied),
      serviceOf(),
    );
    const state = locationOf(start).searchParams.get("state") ?? "";
    const identify = spyOn(SsoProvider, "identify").mockResolvedValue(ann);
    await SsoFlow.callback(
      "google",
      requestOf(
        `http://akan-child/api/user/google/callback?code=c&state=${encodeURIComponent(state)}`,
        `${stateCookie}=${state}; ${planted}`,
        proxied,
      ),
      serviceOf(),
    );
    const redeemedWith = identify.mock.calls[0]?.[2] ?? "";
    expect(redirectUriOf(start)).toBe(SsoProvider.callbackUrl("google", redeemedWith));
    expect(redeemedWith).toBe("https://office.akanjs.com");
  });

  test("a native sign-in redeems the code at the origin its start resolved, whatever the callback carries", async () => {
    AppHosts.declare(["office.akanjs.com"]);
    SignalContext.setHttpPeerResolver(() => null);
    let handoff: NativeSsoStart | null = null;
    const service = serviceOf({
      startNativeSso: async (_type, start) => {
        handoff = start;
        return "native-state";
      },
      takeNativeSso: async (state) => (handoff && state === "native-state" ? { ...handoff, ssoType: "google" } : null),
      handOffNativeSso: async (_start, identify) => {
        await identify();
        return { code: "native-code" };
      },
    });
    const challenge = OAuthPkce.challengeOf("v".repeat(64));
    await SsoFlow.start(
      "google",
      requestOf(
        `http://akan-child/api/user/google?callbackScheme=koyo&codeChallenge=${challenge}&state=n1`,
        "",
        proxied,
      ),
      service,
    );
    const identify = spyOn(SsoProvider, "identify").mockResolvedValue(ann);
    const callback = await SsoFlow.callback(
      "google",
      requestOf("http://akan-child/api/user/google/callback?code=c&state=native-state"),
      service,
    );
    expect(identify).toHaveBeenCalledWith("google", "c", "https://office.akanjs.com");
    expect(callback.headers.get("location")).toBe("koyo://sso/callback?code=native-code&state=n1");
  });

  test("a native sign-in is finished only by the provider it began with", async () => {
    const identify = spyOn(SsoProvider, "identify").mockResolvedValue(ann);
    const start = {
      ssoType: "google" as const,
      callbackScheme: "app",
      codeChallenge: OAuthPkce.challengeOf("v".repeat(64)),
      nonce: "n1",
      origin,
      lang: "en",
      returnPage: false,
    };
    const response = await SsoFlow.callback(
      "facebook",
      requestOf(`${origin}/api/user/facebook/callback?code=c&state=native-state`),
      serviceOf({
        takeNativeSso: async () => start,
        handOffNativeSso: async (_start, identifyWith) =>
          await identifyWith().then(
            () => ({ code: "native-code" }),
            (error: Error) => ({ error: error.message }),
          ),
      }),
    );
    expect(identify).not.toHaveBeenCalled();
    expect(response.headers.get("location")).toBe("app://sso/callback?error=user.error.ssoStateMismatch&state=n1");
  });
});
