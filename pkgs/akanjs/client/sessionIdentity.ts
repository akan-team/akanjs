import { decodeJwtPayload, isRecord } from "akanjs/common";
import { hash8, stableStringify } from "../common/stableHash";
import { heldToken } from "./cookie";

//? Rewritten by every silent token refresh, which would make one account look like another.
const volatileClaims = ["iat", "exp", "nbf", "jti"] as const;
//? Another at every sign-in: `sid` is OpenID Connect's name for it, the other two are `libs/shared`'s.
const sessionClaims = ["sid", "selfSid", "meSid"] as const;

/**
 * A mark of the signed-in account that a token refresh leaves alone, `anon` when signed out. It hashes the whole JWT
 * payload: the claim naming the user lives in the app's own `AddData`, not in `Account`.
 */
export const sessionIdentity = (): string => identityOf(pageToken());

/** Who is signed in, `anon` when nobody is: unlike `sessionIdentity`, one mark for all a person's nicknames and roles. */
export const sessionAccount = (): string => accountOf(pageToken());

/** The same mark whichever session the person is signed in with. */
export const sessionPerson = (): string => personOf(pageToken());

/** Whose the things are that wait on the phone: a user's, also while an admin is signed in beside them. */
export const sessionOwner = (): string => ownerOf(pageToken());

const pageToken = () => (typeof window === "undefined" ? undefined : heldToken());

export const identityOf = (jwt: string | undefined): string => markOf(jwt, (payload) => payload);

/** Who a token names: a claim that carries an `id` counts by it alone, as a new nickname or role leaves the person. */
export const accountOf = (jwt: string | undefined): string => markOf(jwt, idsOf);

export const personOf = (jwt: string | undefined): string => markOf(jwt, idsOfPerson);

export const ownerOf = (jwt: string | undefined): string =>
  markOf(jwt, (payload) => {
    const ids = idsOfPerson(payload);
    return isRecord(payload.self) && "id" in payload.self ? { self: ids.self } : ids;
  });

const idsOfPerson = (payload: Record<string, unknown>) => {
  for (const claim of sessionClaims) delete payload[claim];
  return idsOf(payload);
};

const idsOf = (payload: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(payload).map(([claim, value]) => [claim, isRecord(value) && "id" in value ? value.id : value]),
  );

const markOf = (
  jwt: string | undefined,
  read: (payload: Record<string, unknown>) => Record<string, unknown>,
): string => {
  if (!jwt) return "anon";
  try {
    const payload = decodeJwtPayload<Record<string, unknown>>(jwt);
    for (const claim of volatileClaims) delete payload[claim];
    return hash8(stableStringify(read(payload)));
  } catch {
    return "anon";
  }
};
