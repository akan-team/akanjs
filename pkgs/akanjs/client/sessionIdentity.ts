import { decodeJwtPayload, isRecord } from "akanjs/common";
import { havePeopleMoved, signedInPeople } from "../common/signedInPeople";
import { hash8, stableStringify } from "../common/stableHash";
import { heldToken, sentAuthToken } from "./cookie";
import { lastSignedIn } from "./pagePeople";

//? Rewritten by every silent token refresh, which would make one account look like another.
const volatileClaims = ["iat", "exp", "nbf", "jti"] as const;
//? Another at every sign-in: `sid` is OpenID Connect's name for it, the other two are `libs/shared`'s.
const sessionClaims = ["sid", "selfSid", "meSid"] as const;
//? What tokens call the person beside a record of them: `sub` is the standard's name.
const subjectClaims = ["sub", "id", "uid", "userId", "user_id", "accountId", "account_id"];
//? `lastLoginAt`, and OpenID Connect's `auth_time` and `updated_at`: another at every sign-in, for the same person.
const timeClaims = /^auth_time$|_at$|At$/;

/**
 * A mark of the signed-in account that a token refresh leaves alone, `anon` when signed out. It hashes the whole JWT
 * payload: the claim naming the user lives in the app's own `AddData`, not in `Account`.
 */
export const sessionIdentity = (): string => identityOf(pageToken());

/** Who is signed in, `anon` when nobody is: unlike `sessionIdentity`, one mark for all a person's nicknames and roles. */
export const sessionAccount = (): string => accountOf(pageToken());

/** The same mark whichever session the person is signed in with. */
export const sessionPerson = (): string => personOf(pageToken());

/**
 * Whose the things are that wait on the phone: a user's, also while an admin is signed in beside them. Another mark has
 * them deleted, so a plan or a role beside the claims that name the person does not count.
 */
export const sessionOwner = (): string => ownerOf(pageToken());

const pageToken = () => (typeof window === "undefined" ? undefined : heldToken());

/** The token that a request sent now is answered for. */
export const askingToken = () => (typeof window === "undefined" ? undefined : (sentAuthToken() ?? heldToken()));

/** `signedInPeople` of that token. */
export const askingPeople = () => signedInPeople(askingToken());

/** Whether what was there for the people `before` is there for others now, or for nobody. */
export const hasPassedOn = (before: string | null, people: string | null): boolean =>
  //? A session that ended by itself leaves the page with its person: it is nobody's only once they signed out.
  !!before && (people === "" ? lastSignedIn() === "" : havePeopleMoved(before, people));

/** Whether what was asked for with `asked` is about somebody this page no longer acts for. */
export const isOfFormerPerson = (asked: string | undefined): boolean => {
  const now = askingToken();
  if (!asked || asked === now) return false;
  //? Nobody signed out where a cookie lapsed or a session ended by itself: the one before counts until another is.
  const present = now ? signedInPeople(now) : lastSignedIn();
  return present === "" || havePeopleMoved(signedInPeople(asked), present);
};

export const identityOf = (jwt: string | undefined): string => markOf(jwt, (payload) => payload);

/** Who a token names: a claim that carries an `id` counts by it alone, as a new nickname or role leaves the person. */
export const accountOf = (jwt: string | undefined): string => markOf(jwt, idsOf);

export const personOf = (jwt: string | undefined): string => markOf(jwt, idsOfPerson);

export const ownerOf = (jwt: string | undefined): string =>
  markOf(jwt, (payload) => {
    const ids = idsOfPerson(payload);
    if (hasId(payload.self)) return { self: ids.self };
    const claims = Object.entries(ids);
    const naming = claims.filter(([claim]) => hasId(payload[claim]) || subjectClaims.includes(claim));
    return Object.fromEntries(naming.length ? naming : claims.filter(([claim]) => !timeClaims.test(claim)));
  });

const idsOfPerson = (payload: Record<string, unknown>) => {
  for (const claim of sessionClaims) delete payload[claim];
  return idsOf(payload);
};

const hasId = (value: unknown): value is { id: unknown } => isRecord(value) && "id" in value;

const idsOf = (payload: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(payload).map(([claim, value]) => [claim, hasId(value) ? value.id : value]));

export const markOf = (jwt: string | undefined, read: (payload: Record<string, unknown>) => unknown): string => {
  if (!jwt) return "anon";
  try {
    const payload = decodeJwtPayload<Record<string, unknown>>(jwt);
    for (const claim of volatileClaims) delete payload[claim];
    return hash8(stableStringify(read(payload)));
  } catch {
    return "anon";
  }
};
