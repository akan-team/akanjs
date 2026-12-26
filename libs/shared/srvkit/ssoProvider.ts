import type { option as utilOption } from "@libs/util/server";
import { getApiPrefix } from "akanjs/base";
import { Logger } from "akanjs/common";
import { outsideCall, type OutsideCallOptions } from "akanjs/server";
import { createRemoteJWKSet, importPKCS8, jwtVerify, type JWTVerifyGetKey, SignJWT } from "jose";

import { Err } from "../lib/dict";

type SsoType = utilOption.SSOType;
type OAuthSsoType = Exclude<SsoType, "apple">;
type SsoCredential = utilOption.SSOCredential | utilOption.AppleCredential;

export interface SsoIdentity {
  accountId: string;
  nickname: string;
  legacyAccountId?: string; // the id the account was stored under before, rewritten to `accountId` on sign-in
  verifiedEmails?: string[]; // addresses the provider verified for the account; the old row must hold one to move
  appleRefreshToken?: string; // Apple requires revoking it when the account is deleted (App Store Review 5.1.1(v))
}

interface OAuthSpec {
  authorize: string;
  token: string;
  scope: string[];
  scopeSeparator: " " | ",";
  authorizeParams?: { [key: string]: string };
  identify: (accessToken: string) => Promise<SsoIdentity>;
}

interface KakaoProfile {
  kakao_account?: {
    email?: string;
    is_email_verified?: boolean;
    is_email_valid?: boolean;
    profile?: { nickname?: string };
  };
}
interface NaverProfile {
  response?: { email?: string; name?: string };
}
interface GithubProfile {
  id?: number;
  login?: string;
  name?: string | null;
}
interface GithubEmail {
  email?: string;
  verified?: boolean;
}
interface GoogleProfile {
  email?: string;
  verified_email?: boolean;
  name?: string;
}
interface FacebookProfile {
  email?: string;
  first_name?: string;
  last_name?: string;
}

export class SsoProvider {
  static readonly #logger = new Logger("SsoProvider");
  static readonly #timeoutMs = 20_000;
  static readonly #credentials = new Map<SsoType, SsoCredential>();
  static #appleKeys: JWTVerifyGetKey | null = null;

  //? GitHub names the last day of a version. Meta's rule is two years after the next one, and v27.0 came on 2026-11-04.
  static readonly apiVersions = {
    facebook: { name: "v26.0", supportedUntil: "2028-11-04" },
    github: { name: "2022-11-28", supportedUntil: "2028-03-10" },
  };

  static readonly #specs: { [type in OAuthSsoType]: OAuthSpec } = {
    kakao: {
      authorize: "https://kauth.kakao.com/oauth/authorize",
      token: "https://kauth.kakao.com/oauth/token",
      scope: ["account_email", "profile_nickname"],
      scopeSeparator: ",",
      identify: async (accessToken) => {
        const { kakao_account: account } = await SsoProvider.#api<KakaoProfile>(
          "kakao",
          "https://kapi.kakao.com/v2/user/me",
          {
            headers: { Authorization: `Bearer ${accessToken}` },
          },
        );
        const isVerified = account?.is_email_verified === true && account.is_email_valid !== false;
        return SsoProvider.#emailIdentity("kakao", account?.email, isVerified, account?.profile?.nickname);
      },
    },
    naver: {
      authorize: "https://nid.naver.com/oauth2.0/authorize",
      token: "https://nid.naver.com/oauth2.0/token",
      scope: [],
      scopeSeparator: ",",
      identify: async (accessToken) => {
        const { response } = await SsoProvider.#api<NaverProfile>("naver", "https://openapi.naver.com/v1/nid/me", {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        //? Naver hands out only the address of the Naver account itself, which it has confirmed.
        return SsoProvider.#emailIdentity("naver", response?.email, true, response?.name);
      },
    },
    github: {
      authorize: "https://github.com/login/oauth/authorize",
      token: "https://github.com/login/oauth/access_token",
      scope: ["user"],
      scopeSeparator: " ",
      identify: async (accessToken) => {
        const headers = {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
          "X-GitHub-Api-Version": SsoProvider.apiVersions.github.name,
        };
        const profile = await SsoProvider.#api<GithubProfile>("github", "https://api.github.com/user", { headers });
        if (!profile.id || !profile.login) throw new Err("user.error.ssoProviderFailed", { type: "github" });
        //? Without the list no old row moves, which is the safe answer; signing in by the numeric id does not need it.
        const emails = await SsoProvider.#api<GithubEmail[]>("github", "https://api.github.com/user/emails", {
          headers,
        }).catch(() => []);
        //? A login can be renamed and then registered by someone else; only the numeric id stays with one person.
        return {
          accountId: `github:${profile.id}`,
          nickname: profile.name || profile.login,
          legacyAccountId: profile.login,
          verifiedEmails: (Array.isArray(emails) ? emails : []).flatMap((each) =>
            each.verified === true && each.email ? [each.email] : [],
          ),
        };
      },
    },
    google: {
      authorize: "https://accounts.google.com/o/oauth2/v2/auth",
      token: "https://oauth2.googleapis.com/token",
      scope: ["email", "profile"],
      scopeSeparator: " ",
      //? Without it Google signs the browser's Google session straight back in, so a signed-out member cannot switch.
      authorizeParams: { prompt: "select_account" },
      identify: async (accessToken) => {
        const profile = await SsoProvider.#api<GoogleProfile>(
          "google",
          "https://www.googleapis.com/oauth2/v2/userinfo",
          {
            headers: { Authorization: `Bearer ${accessToken}` },
          },
        );
        return SsoProvider.#emailIdentity("google", profile.email, profile.verified_email === true, profile.name);
      },
    },
    facebook: {
      authorize: `https://www.facebook.com/${SsoProvider.apiVersions.facebook.name}/dialog/oauth`,
      token: `https://graph.facebook.com/${SsoProvider.apiVersions.facebook.name}/oauth/access_token`,
      scope: ["email"],
      scopeSeparator: " ",
      identify: async (accessToken) => {
        const profile = await SsoProvider.#api<FacebookProfile>(
          "facebook",
          `https://graph.facebook.com/${SsoProvider.apiVersions.facebook.name}/me?fields=id,first_name,last_name,email`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
        );
        const nickname = [profile.first_name, profile.last_name].filter(Boolean).join(" ");
        //? Facebook returns `email` only for an address the person has confirmed.
        return SsoProvider.#emailIdentity("facebook", profile.email, true, nickname);
      },
    },
  };

  static configure(ssoOptions: utilOption.SSOOptions) {
    SsoProvider.#credentials.clear();
    for (const [type, credential] of Object.entries(ssoOptions) as [SsoType, SsoCredential | undefined][])
      if (credential) SsoProvider.#credentials.set(type, credential);
  }

  static isConfigured(type: SsoType) {
    const credential = SsoProvider.#credentials.get(type);
    if (!credential?.clientID) return false;
    if (type === "apple") {
      const apple = credential as utilOption.AppleCredential;
      return !!(apple.teamID && apple.keyID && (apple.privateKey || apple.keyFilePath));
    }
    if (type === "google") return !!credential.clientSecret;
    return true;
  }

  static configuredTypes(): SsoType[] {
    return [...SsoProvider.#credentials.keys()].filter((type) => SsoProvider.isConfigured(type));
  }

  static assertConfigured(type: SsoType) {
    if (!SsoProvider.isConfigured(type)) throw new Err("shared.error.ssoNotConfigured", { type });
  }

  static callbackUrl(type: SsoType, origin: string) {
    return `${origin}${getApiPrefix()}/user/${type}/callback`;
  }

  static authorizeUrl(type: SsoType, origin: string, state: string) {
    const params = new URLSearchParams({
      client_id: SsoProvider.#credentialOf(type).clientID,
      redirect_uri: SsoProvider.callbackUrl(type, origin),
      response_type: "code",
      state,
    });
    //? Asking Apple for name or email forces `form_post`, a cross-site POST; without them it answers on the query.
    if (type === "apple") return `https://appleid.apple.com/auth/authorize?${params.toString()}&response_mode=query`;
    const spec = SsoProvider.#specs[type];
    if (spec.scope.length) params.set("scope", spec.scope.join(spec.scopeSeparator));
    for (const [key, value] of Object.entries(spec.authorizeParams ?? {})) params.set(key, value);
    return `${spec.authorize}?${params.toString()}`;
  }

  static async identify(type: SsoType, code: string, origin: string): Promise<SsoIdentity> {
    try {
      if (type === "apple") return await SsoProvider.#identifyApple(code, origin);
      const spec = SsoProvider.#specs[type];
      return await spec.identify(await SsoProvider.#exchange(type, spec.token, code, origin));
    } catch (error) {
      const why = String(error instanceof Error ? (error.cause ?? error.message) : error);
      SsoProvider.#logger.warn(`${type} sign-in failed: ${why}`);
      throw error instanceof Err ? error : SsoProvider.#failed(type, why);
    }
  }

  //* Apple signs the id_token with a key from its published set; the subject counts only once that signature, the
  //* issuer and our client id all check out.
  static async verifyAppleIdToken(
    idToken: string,
    clientId: string,
    keys: JWTVerifyGetKey = SsoProvider.#appleKeySet(),
  ) {
    try {
      const { payload } = await jwtVerify(idToken, keys, {
        issuer: "https://appleid.apple.com",
        audience: clientId,
        algorithms: ["RS256"],
      });
      if (typeof payload.sub === "string" && payload.sub) return payload.sub;
    } catch (error) {
      throw SsoProvider.#failed("apple", `the id_token was refused (${String(error)})`);
    }
    throw SsoProvider.#failed("apple", "the id_token names no subject");
  }

  static #credentialOf(type: SsoType) {
    const credential = SsoProvider.#credentials.get(type);
    if (!credential) throw new Err("shared.error.ssoNotConfigured", { type });
    return credential;
  }

  static #emailIdentity(type: SsoType, email: string | undefined, isVerified: boolean, nickname?: string | null) {
    if (!email) throw SsoProvider.#failed(type, "the profile holds no email address");
    if (!isVerified) throw new Err("user.error.ssoEmailNotVerified", { type });
    return { accountId: email, nickname: nickname ?? "" };
  }

  static async #exchange(type: SsoType, tokenUrl: string, code: string, origin: string) {
    const credential = SsoProvider.#credentialOf(type);
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: credential.clientID,
      redirect_uri: SsoProvider.callbackUrl(type, origin),
      code,
      ...(credential.clientSecret ? { client_secret: credential.clientSecret } : {}),
    });
    const data = await SsoProvider.#api<{ access_token?: string }>(
      type,
      tokenUrl,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body,
      },
      //? GitHub refuses a code with status 200 and an error in the body.
      { outcomeOfAnswer: ({ access_token }) => (access_token ? "ok" : "failed") },
    );
    if (!data.access_token)
      throw Object.assign(new Err("shared.error.failedToGetAccessToken", { type }), {
        cause: `${tokenUrl} answered 200${SsoProvider.#wordsOf(data, body)}`,
      });
    return data.access_token;
  }

  static async #identifyApple(code: string, origin: string): Promise<SsoIdentity> {
    const credential = SsoProvider.#credentialOf("apple") as utilOption.AppleCredential;
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: credential.clientID,
      client_secret: await SsoProvider.#appleClientSecret(credential),
      redirect_uri: SsoProvider.callbackUrl("apple", origin),
      code,
    });
    const tokens = await SsoProvider.#api<{ id_token?: string; refresh_token?: string }>(
      "apple",
      "https://appleid.apple.com/auth/token",
      { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body },
    );
    if (!tokens.id_token) throw new Err("shared.error.noAppleIdToken");
    const subject = await SsoProvider.verifyAppleIdToken(tokens.id_token, credential.clientID);
    return {
      accountId: `apple:${subject}`,
      nickname: "",
      ...(tokens.refresh_token ? { appleRefreshToken: tokens.refresh_token } : {}),
    };
  }

  static async revokeApple(refreshToken: string) {
    const credential = SsoProvider.#credentials.get("apple") as utilOption.AppleCredential | undefined;
    if (!credential) return false;
    try {
      const body = new URLSearchParams({
        client_id: credential.clientID,
        client_secret: await SsoProvider.#appleClientSecret(credential),
        token: refreshToken,
        token_type_hint: "refresh_token",
      });
      return await outsideCall("apple", async () => {
        const response = await fetch("https://appleid.apple.com/auth/revoke", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body,
          signal: AbortSignal.timeout(SsoProvider.#timeoutMs),
        });
        if (!response.ok) throw SsoProvider.#failed("apple", `the revocation answered ${response.status}`);
        return true;
      });
    } catch {
      //? A key that no longer signs or a network failure ends the same as a refusal: the caller logs it.
      return false;
    }
  }

  // Apple's client secret is a short-lived ES256 JWT signed with the team's private key, not a static value.
  static async #appleClientSecret(credential: utilOption.AppleCredential) {
    const pem = credential.privateKey || (credential.keyFilePath ? await Bun.file(credential.keyFilePath).text() : "");
    if (!pem) throw new Err("shared.error.ssoNotConfigured", { type: "apple" });
    const key = await importPKCS8(pem, "ES256");
    return await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: credential.keyID })
      .setIssuer(credential.teamID)
      .setAudience("https://appleid.apple.com")
      .setSubject(credential.clientID)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(key);
  }

  static #appleKeySet() {
    SsoProvider.#appleKeys ??= createRemoteJWKSet(new URL("https://appleid.apple.com/auth/keys"));
    return SsoProvider.#appleKeys;
  }

  static async #api<T>(
    type: SsoType,
    url: string,
    init: RequestInit = {},
    options?: OutsideCallOptions<T>,
  ): Promise<T> {
    const [step = url] = url.split("?");
    const call = async () => {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(SsoProvider.#timeoutMs) });
      const body = (await response.json().catch(() => null)) as T | null;
      if (response.ok && body) return body;
      const words = SsoProvider.#wordsOf(body, init.body, new Headers(init.headers).get("authorization"));
      throw SsoProvider.#failed(type, `${step} answered ${response.status}${words}`);
    };
    return await outsideCall(type, call, options).catch((error: unknown) => {
      if (error instanceof Err) throw error;
      const why = error instanceof Error ? error.message : String(error);
      throw SsoProvider.#failed(type, `${step} did not answer (${why})`);
    });
  }

  static #failed(type: SsoType, cause: string) {
    return Object.assign(new Err("user.error.ssoProviderFailed", { type }), { cause });
  }

  //? Security: Kakao repeats the code it refuses and Facebook the token, and whoever reads the log could still use them.
  static #wordsOf(answer: unknown, sent: RequestInit["body"], authorization: string | null = null) {
    const { error, error_description: description } = (answer ?? {}) as {
      error?: unknown;
      error_description?: unknown;
    };
    const { message } = (error ?? {}) as { message?: unknown };
    const words = [error, message, description].filter((word) => typeof word === "string").join(": ");
    if (!words) return "";
    const body = sent instanceof URLSearchParams ? sent : new URLSearchParams();
    const secrets = [body.get("code"), body.get("client_secret"), authorization?.replace(/^Bearer /, "")];
    const kept = secrets
      .filter((secret): secret is string => !!secret)
      .flatMap((secret) => [secret, encodeURIComponent(secret)])
      .reduce((text, secret) => text.replaceAll(secret, "***"), words);
    return ` (${kept.replace(/[\s\p{Cc}]+/gu, " ").slice(0, 300)})`;
  }
}
