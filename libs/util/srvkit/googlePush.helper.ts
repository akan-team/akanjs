import { createRemoteJWKSet, decodeJwt, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import { Err } from "../lib/dict";

export interface GooglePushOptions {
  /** The audience named in the push subscription; without one there it is the address that is called. */
  audience: string;
  /** The address of the service account the push subscription signs in with. */
  serviceAccount: string;
}

/** The token a push subscription of Google Cloud Pub/Sub signs each call with. */
export class GooglePush {
  static readonly #issuers = ["https://accounts.google.com", "accounts.google.com"];
  readonly #keys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

  constructor(readonly options: GooglePushOptions) {}

  async verify(token: string): Promise<void> {
    const { audience, serviceAccount } = this.options;
    //? Looked at first, so that a call that does not even claim to be the account never has Google asked for its keys.
    const { email, email_verified: isVerified } = decodeJwt(token);
    if (email !== serviceAccount || isVerified !== true) throw new TypeError("it is signed in as another account");
    await jwtVerify(token, this.#keyOf, {
      algorithms: ["RS256"],
      issuer: GooglePush.#issuers,
      audience,
      requiredClaims: ["exp"],
    });
  }

  readonly #keyOf: JWTVerifyGetKey = async (header, jws) =>
    await this.#keys(header, jws).catch((error: unknown) => {
      if (error instanceof errors.JWKSNoMatchingKey || error instanceof errors.JWKSMultipleMatchingKeys) throw error;
      throw Object.assign(new Err("util.error.storeUnreachable"), { cause: `Google's keys: ${String(error)}` });
    });
}
