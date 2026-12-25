import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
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
});
