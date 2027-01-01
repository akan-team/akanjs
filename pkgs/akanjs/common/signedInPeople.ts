import { isRecord } from "./isRecord";
import { decodeJwtPayload } from "./jwtDecode";
import { hash8, stableStringify } from "./stableHash";

//? `libs/shared`'s user and the admin who may be signed in beside them.
const besideClaims = ["self", "me"];
//? The first that a token has names the person, as a workspace or a billing account beside it may change: `sub` is the
//? standard's name.
const personClaims = ["sub", "userId", "user_id", "uid", "user", "id", "member", "admin", "accountId", "account_id"];
//? Held as a record alone: a text or a flag under one of these may say the kind of person.
const recordClaims = [...besideClaims, "user", "member", "admin"];

/**
 * A mark for each person a token names, a space between them: empty where there is no token, `null` where no usual claim
 * says whom it names. Another role, name or session leaves them.
 */
export const signedInPeople = (jwt: string | undefined): string | null => {
  if (!jwt) return "";
  try {
    const claims = decodeJwtPayload<Record<string, unknown>>(jwt);
    const idOf = (claim: string) => {
      const value = claims[claim];
      const id = recordClaims.includes(claim) ? isRecord(value) && value.id : value;
      return typeof id === "string" || typeof id === "number" ? id : null;
    };
    const isHeld = (claim: string) => idOf(claim) !== null;
    const beside = besideClaims.filter(isHeld);
    const first = personClaims.filter(isHeld).slice(0, 1);
    const named = beside.length ? beside : first[0] === "user" ? ["user", "admin"].filter(isHeld) : first;
    return named.map((claim) => hash8(stableStringify([claim, idOf(claim)]))).join(" ") || null;
  } catch {
    return null;
  }
};

/** Whether somebody came in the place of somebody who went: who joins another, or leaves one, moves no account. */
export const havePeopleMoved = (before: string | null, now: string | null): boolean => {
  if (!before || !now) return false;
  const [former, present] = [before.split(" "), now.split(" ")];
  return present.some((mark) => !former.includes(mark)) && former.some((mark) => !present.includes(mark));
};
