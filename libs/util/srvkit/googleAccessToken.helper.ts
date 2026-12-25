import { createPrivateKey, type KeyObject } from "node:crypto";
import { SignJWT } from "jose";
import { Err } from "../lib/dict";

export interface GoogleServiceAccount {
  client_email: string;
  // The account's PEM text.
  private_key: string;
}

export type GoogleTokenAnswer = { token: string } | { isRefused: boolean; reason: string };

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

//? https://developers.google.com/identity/protocols/oauth2/service-account#httprest
export class GoogleAccessToken {
  static readonly url = "https://oauth2.googleapis.com/token";
  static readonly timeoutMs = 15_000;
  static readonly marginMs = 5 * 60 * 1000;
  readonly #email: string;
  readonly #key: KeyObject;
  readonly #scope: string;
  readonly #url: string;
  #held: { answer: Promise<GoogleTokenAnswer>; endsAt: number } | null = null;

  constructor(account: GoogleServiceAccount, scope: string, url: string = GoogleAccessToken.url) {
    this.#email = account.client_email;
    this.#key = GoogleAccessToken.#keyOf(account);
    this.#scope = scope;
    this.#url = url;
  }

  static #keyOf({ client_email, private_key }: GoogleServiceAccount) {
    try {
      return createPrivateKey(private_key.replace(/\\n/g, "\n"));
    } catch {
      throw new Err("util.error.serviceAccountKeyUnreadable", { account: client_email });
    }
  }

  async get(): Promise<GoogleTokenAnswer> {
    if (this.#held && Date.now() < this.#held.endsAt) return await this.#held.answer;
    const { promise, resolve } = Promise.withResolvers<GoogleTokenAnswer>();
    const held = { answer: promise, endsAt: Number.POSITIVE_INFINITY };
    this.#held = held;
    const { answer, lifetimeMs } = await this.#request();
    held.endsAt = Date.now() + lifetimeMs - GoogleAccessToken.marginMs;
    resolve(answer);
    return answer;
  }

  forget() {
    this.#held = null;
  }

  async #request(): Promise<{ answer: GoogleTokenAnswer; lifetimeMs: number }> {
    try {
      const assertion = await new SignJWT({ scope: this.#scope })
        .setProtectedHeader({ alg: "RS256", typ: "JWT" })
        .setIssuer(this.#email)
        .setAudience(this.#url)
        .setIssuedAt()
        .setExpirationTime("1h")
        .sign(this.#key);
      const response = await fetch(this.#url, {
        method: "POST",
        body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
        signal: AbortSignal.timeout(GoogleAccessToken.timeoutMs),
      });
      const body = (await response.json().catch(() => ({}))) as TokenResponse;
      if (body.access_token)
        return { answer: { token: body.access_token }, lifetimeMs: (body.expires_in ?? 3_600) * 1_000 };
      const reason = body.error_description ?? body.error ?? `status ${response.status}`;
      const isRefused = response.status < 500 && response.status !== 429;
      return { answer: { isRefused, reason }, lifetimeMs: 0 };
    } catch (error) {
      return { answer: { isRefused: false, reason: String(error) }, lifetimeMs: 0 };
    }
  }
}
