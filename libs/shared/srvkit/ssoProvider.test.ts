import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Logger } from "akanjs/common";
import { createLocalJWKSet, exportJWK, exportPKCS8, generateKeyPair, type JWK, jwtVerify, SignJWT } from "jose";

import { SsoProvider } from "./ssoProvider";

process.env.AKAN_PUBLIC_APP_NAME ??= "shared";
process.env.AKAN_PUBLIC_REPO_NAME ??= "akanjs";
process.env.AKAN_PUBLIC_SERVE_DOMAIN ??= "localhost";

const origin = "https://app.example.com";
const clientId = "com.example.app";
const providers = {
  google: { clientID: "google-client", clientSecret: "google-secret" },
  github: { clientID: "github-client", clientSecret: "github-secret" },
  kakao: { clientID: "kakao-client" },
  facebook: { clientID: "facebook-client", clientSecret: "facebook-secret" },
  apple: { clientID: clientId, teamID: "TEAM", keyID: "KEY", keyFilePath: "/dev/null" },
};

describe("SsoProvider", () => {
  let privateKey: CryptoKey;
  let jwks: ReturnType<typeof createLocalJWKSet>;
  let publicJwk: JWK;
  const idToken = async ({
    iss = "https://appleid.apple.com",
    aud = clientId,
    sub = "000123.abc",
    expiresIn = "5m",
  } = {}) =>
    await new SignJWT({ sub })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setIssuer(iss)
      .setAudience(aud)
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(privateKey);

  beforeAll(async () => {
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: "test", alg: "RS256" };
    publicJwk = jwk;
    jwks = createLocalJWKSet({ keys: [jwk] });
    SsoProvider.configure(providers);
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });
  const originalFetch = globalThis.fetch;
  const answer = (bodies: unknown[]) => {
    const queue = [...bodies];
    spyOn(globalThis, "fetch").mockImplementation(
      (async () => new Response(JSON.stringify(queue.shift() ?? {}), { status: 200 })) as unknown as typeof fetch,
    );
  };

  test("an authorize URL carries the state and a callback under the API prefix", () => {
    const url = new URL(SsoProvider.authorizeUrl("google", origin, "state-1"));
    expect(url.searchParams.get("state")).toBe("state-1");
    expect(url.searchParams.get("redirect_uri")).toBe(`${origin}/api/user/google/callback`);
    expect(url.searchParams.get("scope")).toBe("email profile");
  });

  test("Google always shows its account chooser, so a signed-out member can pick another account", () => {
    const url = new URL(SsoProvider.authorizeUrl("google", origin, "state-1"));
    expect(url.searchParams.get("prompt")).toBe("select_account");
  });

  test("Apple is asked to answer on the query, without the scopes that force a cross-site form post", () => {
    const url = new URL(SsoProvider.authorizeUrl("apple", origin, "state-2"));
    expect(url.searchParams.get("response_mode")).toBe("query");
    expect(url.searchParams.get("scope")).toBeNull();
  });

  test("an unconfigured provider is refused", () => {
    expect(() => SsoProvider.assertConfigured("naver")).toThrow();
  });

  test("an Apple id token is believed only with Apple's signature, issuer, our audience and a live expiry", async () => {
    expect(await SsoProvider.verifyAppleIdToken(await idToken(), clientId, jwks)).toBe("000123.abc");
    await expect(SsoProvider.verifyAppleIdToken(await idToken({ aud: "other" }), clientId, jwks)).rejects.toThrow();
    await expect(
      SsoProvider.verifyAppleIdToken(await idToken({ iss: "https://evil" }), clientId, jwks),
    ).rejects.toThrow();
    await expect(SsoProvider.verifyAppleIdToken(await idToken({ expiresIn: "-1m" }), clientId, jwks)).rejects.toThrow();
    const forged = await new SignJWT({ sub: "x" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("https://appleid.apple.com")
      .setAudience(clientId)
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode("guessable"));
    await expect(SsoProvider.verifyAppleIdToken(forged, clientId, jwks)).rejects.toThrow();
  });

  test("GitHub is identified by its numeric id, keeping the login and its verified addresses to migrate old rows", async () => {
    answer([
      { access_token: "t" },
      { id: 42, login: "alice", name: null },
      [
        { email: "alice@example.com", verified: true, primary: true },
        { email: "old@example.com", verified: false, primary: false },
      ],
    ]);
    expect(await SsoProvider.identify("github", "code", origin)).toEqual({
      accountId: "github:42",
      nickname: "alice",
      legacyAccountId: "alice",
      verifiedEmails: ["alice@example.com"],
    });
  });

  test("a GitHub account whose addresses cannot be read still signs in, with no address to migrate on", async () => {
    let call = 0;
    spyOn(globalThis, "fetch").mockImplementation((async () => {
      call += 1;
      if (call === 3) return new Response("{}", { status: 403 });
      return new Response(JSON.stringify(call === 1 ? { access_token: "t" } : { id: 7, login: "bob" }), {
        status: 200,
      });
    }) as unknown as typeof fetch);
    expect((await SsoProvider.identify("github", "code", origin)).verifiedEmails).toEqual([]);
  });

  test("Facebook is called at one version from the dialog to the profile, and GitHub's API at a named one", async () => {
    const calls: { url: string; githubVersion: string | null }[] = [];
    const queue = [
      { access_token: "t" },
      { email: "ann@example.com", first_name: "Ann" },
      { access_token: "t" },
      { id: 42, login: "ann" },
      [],
    ];
    spyOn(globalThis, "fetch").mockImplementation((async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), githubVersion: new Headers(init?.headers).get("x-github-api-version") });
      return Response.json(queue.shift());
    }) as unknown as typeof fetch);
    await SsoProvider.identify("facebook", "code", origin);
    await SsoProvider.identify("github", "code", origin);

    const { facebook, github } = SsoProvider.apiVersions;
    const facebookUrls = [SsoProvider.authorizeUrl("facebook", origin, "state-1"), ...calls.map(({ url }) => url)];
    expect(facebookUrls.slice(0, 3).map((url) => new URL(url).pathname)).toEqual([
      `/${facebook.name}/dialog/oauth`,
      `/${facebook.name}/oauth/access_token`,
      `/${facebook.name}/me`,
    ]);
    const githubCalls = calls.filter(({ url }) => url.startsWith("https://api.github.com/"));
    expect(githubCalls.map(({ githubVersion }) => githubVersion)).toEqual([github.name, github.name]);
  });

  test("an email the provider has not verified does not sign anyone in", async () => {
    answer([{ access_token: "t" }, { email: "ann@example.com", verified_email: false, name: "Ann" }]);
    await expect(SsoProvider.identify("google", "code", origin)).rejects.toThrow(/ssoEmailNotVerified/);
    answer([{ access_token: "t" }, { kakao_account: { email: "ann@example.com", is_email_verified: false } }]);
    await expect(SsoProvider.identify("kakao", "code", origin)).rejects.toThrow(/ssoEmailNotVerified/);
    answer([{ access_token: "t" }, { email: "ann@example.com", verified_email: true, name: "Ann" }]);
    expect(await SsoProvider.identify("google", "code", origin)).toEqual({
      accountId: "ann@example.com",
      nickname: "Ann",
    });
  });

  test("a provider error status is a refusal, never a profile", async () => {
    spyOn(globalThis, "fetch").mockImplementation(
      (async () => new Response("{}", { status: 401 })) as unknown as typeof fetch,
    );
    await expect(SsoProvider.identify("google", "code", origin)).rejects.toThrow(/ssoProviderFailed/);
  });

  test("the metrics count each call under the provider's name", async () => {
    const { __akanMetricRegistry: registry } = process as unknown as {
      __akanMetricRegistry: {
        snapshot: () => { name: string; samples: { labels: Record<string, string>; value: number }[] }[];
      };
    };
    const countOf = (type: "google" | "github", outcome: string) =>
      registry
        .snapshot()
        .find(({ name }) => name === "akan_outside_calls_total")
        ?.samples.find(({ labels }) => labels.service === type && labels.outcome === outcome)?.value ?? 0;
    const signIn = async (outcome: string, type: "google" | "github" = "google") => {
      const before = countOf(type, outcome);
      await SsoProvider.identify(type, "code", origin).catch(() => undefined);
      return countOf(type, outcome) - before;
    };
    answer([{ access_token: "token" }, { email: "ann@client.test", verified_email: true }]);
    expect(await signIn("ok")).toBe(2);
    const replies: [string, () => Response][] = [
      ["failed", () => new Response("{}", { status: 401 })],
      [
        "timeout",
        () => {
          throw new DOMException("The operation timed out.", "TimeoutError");
        },
      ],
    ];
    for (const [outcome, reply] of replies) {
      spyOn(globalThis, "fetch").mockImplementation((async () => reply()) as unknown as typeof fetch);
      expect(await signIn(outcome)).toBe(1);
    }
    answer([{ error: "bad_verification_code" }]);
    expect(await signIn("failed", "github")).toBe(1);
    expect(await signIn("ok", "github")).toBe(0);
  });

  describe("what the server log says of a sign-in that failed", () => {
    const code = "4/0Af_code-of-this-sign-in";
    const secrets = [code, encodeURIComponent(code), "google-secret", "github-secret", "the-access-token"];
    const linesOf = async (type: "google" | "github" | "kakao" | "apple", replies: (() => Response)[]) => {
      const warn = spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      const queue = [...replies];
      spyOn(globalThis, "fetch").mockImplementation(
        (async () => queue.shift()?.() ?? new Response("{}")) as unknown as typeof fetch,
      );
      try {
        const key = await SsoProvider.identify(type, code, origin).catch((error: Error) => error.message);
        const lines = warn.mock.calls.map(([line]) => String(line));
        for (const secret of secrets) expect(lines.join("\n")).not.toContain(secret);
        return { key, lines };
      } finally {
        warn.mockRestore();
      }
    };
    const json = (body: unknown, status = 200) => Response.json(body, { status });
    const token = () => json({ access_token: "the-access-token" });

    test("names the provider, the step, the status and the provider's own words", async () => {
      const error = { error: "invalid_client", error_description: "The provided client secret is invalid." };
      const { key, lines } = await linesOf("google", [() => json(error, 401)]);
      expect(key).toBe("user.error.ssoProviderFailed");
      expect(lines).toEqual([
        "google sign-in failed: https://oauth2.googleapis.com/token answered 401 (invalid_client: The provided client secret is invalid.)",
      ]);
      const profile = await linesOf("google", [
        token,
        () => json({ error: { code: 403, message: "API is off" } }, 403),
      ]);
      expect(profile.lines).toEqual([
        "google sign-in failed: https://www.googleapis.com/oauth2/v2/userinfo answered 403 (API is off)",
      ]);
    });

    test("reads a refusal that comes with status 200, as GitHub's does", async () => {
      const { key, lines } = await linesOf("github", [
        () => json({ error: "bad_verification_code", error_description: "The code passed is incorrect or expired." }),
      ]);
      expect(key).toBe("shared.error.failedToGetAccessToken");
      expect(lines).toEqual([
        "github sign-in failed: https://github.com/login/oauth/access_token answered 200 (bad_verification_code: The code passed is incorrect or expired.)",
      ]);
    });

    test("leaves out a code or a token the provider repeats, and any line break", async () => {
      const kakao = await linesOf("kakao", [
        () => json({ error: "invalid_grant", error_description: `code not found for\ncode=${code}` }, 400),
      ]);
      expect(kakao.lines).toEqual([
        "kakao sign-in failed: https://kauth.kakao.com/oauth/token answered 400 (invalid_grant: code not found for code=***)",
      ]);
      const google = await linesOf("google", [
        token,
        () => json({ error: { message: "Malformed access token the-access-token" } }, 401),
      ]);
      expect(google.lines[0]).toEndWith("answered 401 (Malformed access token ***)");
    });

    test("tells a network failure, an answer that is no JSON and a missing address", async () => {
      const refused = await linesOf("google", [
        () => {
          throw new Error("getaddrinfo ENOTFOUND oauth2.googleapis.com");
        },
      ]);
      expect(refused).toEqual({
        key: "user.error.ssoProviderFailed",
        lines: [
          "google sign-in failed: https://oauth2.googleapis.com/token did not answer (getaddrinfo ENOTFOUND oauth2.googleapis.com)",
        ],
      });
      const page = await linesOf("google", [() => new Response("<html>", { status: 502 })]);
      expect(page.lines).toEqual(["google sign-in failed: https://oauth2.googleapis.com/token answered 502"]);
      const nameless = await linesOf("kakao", [token, () => json({ kakao_account: {} })]);
      expect(nameless.lines).toEqual(["kakao sign-in failed: the profile holds no email address"]);
    });

    test("tells an Apple key that signs nothing", async () => {
      const { key, lines } = await linesOf("apple", []);
      expect(key).toBe("shared.error.ssoNotConfigured");
      expect(lines).toEqual(["apple sign-in failed: shared.error.ssoNotConfigured"]);
    });
  });

  describe("Sign in with Apple, from its token to its end", () => {
    const answered = (reply: (url: string, body: URLSearchParams) => Response) =>
      spyOn(globalThis, "fetch").mockImplementation((async (url: string | URL, init?: RequestInit) =>
        reply(String(url), new URLSearchParams(String(init?.body ?? "")))) as unknown as typeof fetch);
    let publicKey: CryptoKey;
    beforeEach(async () => {
      const pair = await generateKeyPair("ES256", { extractable: true });
      publicKey = pair.publicKey;
      const { keyFilePath: _file, ...apple } = providers.apple;
      SsoProvider.configure({ ...providers, apple: { ...apple, privateKey: await exportPKCS8(pair.privateKey) } });
    });
    afterEach(() => SsoProvider.configure(providers));

    test("a sign-in hands Apple's refresh token on, the client secret signed with a key given as text", async () => {
      const token = await idToken({ sub: "000777.def" });
      let secret = "";
      answered((url, body) => {
        if (!url.endsWith("/auth/token")) return Response.json({ keys: [publicJwk] });
        secret = body.get("client_secret") ?? "";
        return Response.json({ id_token: token, refresh_token: "apple-refresh" });
      });
      expect(await SsoProvider.identify("apple", "code", origin)).toEqual({
        accountId: "apple:000777.def",
        nickname: "",
        appleRefreshToken: "apple-refresh",
      });
      const { protectedHeader } = await jwtVerify(secret, publicKey, { issuer: "TEAM", subject: clientId });
      expect(protectedHeader.kid).toBe("KEY");
    });

    test("revoking names the refresh token to Apple", async () => {
      const sent: [string, URLSearchParams][] = [];
      answered((url, body) => {
        sent.push([url, body]);
        return new Response("");
      });
      expect(await SsoProvider.revokeApple("apple-refresh")).toBe(true);
      expect(sent[0]?.[0]).toBe("https://appleid.apple.com/auth/revoke");
      expect(Object.fromEntries(sent[0]?.[1] ?? [])).toMatchObject({
        token: "apple-refresh",
        token_type_hint: "refresh_token",
        client_id: clientId,
      });
    });

    test("a refusal, a lost network and no Apple settings answer false instead of throwing", async () => {
      answered(() => new Response("{}", { status: 400 }));
      expect(await SsoProvider.revokeApple("apple-refresh")).toBe(false);
      answered(() => {
        throw new Error("offline");
      });
      expect(await SsoProvider.revokeApple("apple-refresh")).toBe(false);
      SsoProvider.configure({ google: providers.google });
      expect(await SsoProvider.revokeApple("apple-refresh")).toBe(false);
    });
  });

  describe("provider availability", () => {
    afterEach(() => SsoProvider.configure(providers));

    test("reports only providers with complete credentials as configured", () => {
      SsoProvider.configure({
        google: { clientID: "google-id", clientSecret: "" },
        apple: { clientID: clientId, teamID: "TEAM", keyID: "KEY" },
      });
      expect(SsoProvider.isConfigured("google")).toBe(false);
      expect(SsoProvider.isConfigured("apple")).toBe(false);
      expect(SsoProvider.configuredTypes()).toEqual([]);
      expect(() => SsoProvider.assertConfigured("google")).toThrow(/ssoNotConfigured/);
      expect(() => SsoProvider.assertConfigured("apple")).toThrow(/ssoNotConfigured/);

      SsoProvider.configure({
        google: { clientID: "google-id", clientSecret: "google-secret" },
        apple: { clientID: clientId, teamID: "TEAM", keyID: "KEY", privateKey: "pem" },
      });
      expect(SsoProvider.isConfigured("google")).toBe(true);
      expect(SsoProvider.isConfigured("apple")).toBe(true);
      expect(SsoProvider.configuredTypes()).toEqual(["google", "apple"]);
    });
  });
});
