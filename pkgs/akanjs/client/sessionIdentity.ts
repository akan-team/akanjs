import { decodeJwtPayload } from "akanjs/common";
import { hash8, stableStringify } from "../common/stableHash";
import { getAuthToken, getSessionClaims } from "./cookie";

//? Rewritten by every silent token refresh, which would make one account look like another.
const volatileClaims = ["iat", "exp", "nbf", "jti"] as const;

/**
 * A mark of the signed-in account that a token refresh leaves alone, `anon` when signed out. It hashes the whole JWT
 * payload: the claim naming the user lives in the app's own `AddData`, not in `Account`.
 */
export const sessionIdentity = (): string =>
  typeof window === "undefined" ? "anon" : identityOf(getAuthToken() ?? getSessionClaims());

export const identityOf = (jwt: string | undefined): string => {
  if (!jwt) return "anon";
  try {
    const payload = decodeJwtPayload<Record<string, unknown>>(jwt);
    for (const claim of volatileClaims) delete payload[claim];
    return hash8(stableStringify(payload));
  } catch {
    return "anon";
  }
};
