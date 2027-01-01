import { havePeopleMoved } from "../common/signedInPeople";

interface PagePeople {
  lastSignedIn?: string | null;
  shownFor?: string | null;
  onNoted?: (before: string | null) => void;
}

//? On globalThis: the store's bundle and those of the lists hold copies of this module. Apart from `clientRuntime.ts`,
//? which they would carry whole.
const pagePeopleKey = Symbol.for("akanjs.client.people");
const globalWithPeople = globalThis as typeof globalThis & { [pagePeopleKey]?: PagePeople };
const state = globalWithPeople[pagePeopleKey] ?? {};
globalWithPeople[pagePeopleKey] = state;

/**
 * `signedInPeople` of the token the page last acted with: empty once somebody signed out, left as it is by a session that
 * ends by itself.
 */
export const lastSignedIn = () => state.lastSignedIn ?? null;

export const noteSignedIn = (people: string | null) => {
  const before = lastSignedIn();
  state.lastSignedIn = people;
  state.onNoted?.(before);
};

/** `onNoted` is told, at each token the page acts with from now on, whose the one before was. */
export const followNoted = (onNoted: (before: string | null) => void) => {
  state.onNoted = onNoted;
};

/** Whether what was there for the people `before` is there for others now, or for nobody. */
export const hasPassedOn = (before: string | null, people: string | null): boolean =>
  //? A session that ended by itself leaves the page with its person: it is nobody's only once they signed out.
  !!before && (people === "" ? state.lastSignedIn === "" : havePeopleMoved(before, people));

/**
 * `signedInPeople` of whoever the server drew the page on screen for, not known where no server did. A part of the page
 * that starts late asks here, as the account may have moved since.
 */
export const shownFor = () => state.shownFor ?? null;

export const noteShownFor = (people: string | null | undefined) => {
  state.shownFor = people;
};
