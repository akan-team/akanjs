import {
  csrLocation,
  type CsrNavigationPhase,
  type CsrPageType,
  type CsrStackAccount,
  type CsrStackEntry,
  type History,
  type Location,
} from "akanjs/client";
import { decodeJwtPayload, isQueryEqual } from "akanjs/common";
import { isSamePath } from "../client/routePath";
import { sessionAccount } from "../client/sessionIdentity";
import { keepRecent } from "../common/keepRecent";
import { pageStorage } from "../common/pageStorage";
import { BrowserEntry } from "./browserEntry";
import { CsrGuards } from "./CsrGuards";
import { CsrLaidPages } from "./CsrLaidPages";
import { CsrServer } from "./CsrServer";

interface CsrStackState {
  history: History;
  location: Location;
  prevLocation: Location | null;
  pendingLocation: Location | null;
  phase: CsrNavigationPhase;
}

interface StoredStack {
  idx: number;
  entries: { href: string; entryId: string; admitted?: string; isLaid?: true }[];
}

interface KeptStack extends StoredStack {
  savedAt: number;
  account: string;
  target: string;
}

/**
 * Which history entries keep a mounted page. The current, previous and pending entries are live. Below them the
 * nearest `retainLimit` stack entries stay mounted but hidden, so going back reveals each with its state instead of
 * mounting it again, and every `cache` route visited keeps one page for the whole session.
 */
export class CsrStack {
  static retainLimit = 3;
  static #seq = 0;
  static readonly #ahead = new Set<string>();
  static readonly #anew = new Map<string, number>();
  static readonly #session = Math.random().toString(36).slice(2, 8);
  /** How long after the app was last left a fresh start of it opens on the stack it had, not on its index page. */
  static resumeLimitMs = 6 * 60 * 60 * 1000;
  static readonly #storageKey = "akan.csr.stack";
  static readonly #keptKey = "akan.csr.stack.kept";
  //? WebKit refuses more than 100 history writes in 30 seconds, and the start itself makes some.
  static readonly #resumedEntries = 50;

  /** Kept per tab, so a reload — or a WebView whose content process died and reloaded — gets its stack back. */
  static save(history: History) {
    const stack = CsrStack.#storable(history);
    if (stack) CsrStack.#write("sessionStorage", CsrStack.#storageKey, stack);
  }

  /**
   * Kept past the app's own end, for `resume`: the system ends an app left in the background, and Android makes a new
   * WebView at `/` when its renderer goes, and either clears sessionStorage. Only as the app is left, so a screen that
   * brings the app down while it is shown is not the one the next start opens.
   */
  static keep(history: History) {
    const stack = CsrStack.#storable(history);
    const target = window.__AKAN_MOBILE_TARGET__?.name;
    if (!stack || !target) return;
    const kept: KeptStack = { ...stack, savedAt: Date.now(), account: sessionAccount(), target };
    CsrStack.#write("localStorage", CsrStack.#keptKey, kept);
  }

  static #storable(history: History): StoredStack | null {
    const entries = history.locations.flatMap((location) => {
      const { href, entryId } = location;
      const isLaid = CsrLaidPages.has(location) || undefined;
      return entryId ? [{ href, entryId, admitted: CsrGuards.admittedAccount(location), isLaid }] : [];
    });
    return entries.length === history.locations.length ? { idx: history.idx, entries } : null;
  }

  static #write(kind: "localStorage" | "sessionStorage", key: string, stack: StoredStack) {
    try {
      pageStorage(kind)?.setItem(key, JSON.stringify(stack));
    } catch {
      // Storage refused (quota, a locked-down WebView): the stack simply starts over after a reload.
    }
  }

  /**
   * On an app's fresh start, lays the stack it had back as this document's entries and as the tab's stack, so
   * `restore` takes it up: only when it was left under `resumeLimitMs` ago, in `lang`, by the account signed in now.
   * Entries ahead of the one it was on are dropped, since the browser has no forward to give them. A kept stack is
   * taken up once. `false` leaves the start where it was.
   */
  static resume(lang: string) {
    const kept = CsrStack.#kept();
    CsrStack.#forget();
    if (!kept || kept.entries[kept.idx]?.href.split(/[/?#]/)[1] !== lang) return false;
    const entries = kept.entries.slice(Math.max(0, kept.idx + 1 - CsrStack.#resumedEntries), kept.idx + 1);
    try {
      entries.forEach(({ href, entryId }, idx) => {
        const state = BrowserEntry.stateOf({ entryId }, idx);
        if (idx === 0) csrLocation.replace(state, href);
        else csrLocation.push(state, href);
      });
    } catch {
      return false;
    }
    CsrStack.#write("sessionStorage", CsrStack.#storageKey, { idx: entries.length - 1, entries });
    return true;
  }

  static #forget() {
    try {
      localStorage.removeItem(CsrStack.#keptKey);
    } catch {
      // Storage refused: nothing was kept either.
    }
  }

  static #kept(): KeptStack | null {
    try {
      const kept = JSON.parse(localStorage.getItem(CsrStack.#keptKey) ?? "null") as KeptStack | null;
      if (!kept || !Array.isArray(kept.entries) || !Number.isInteger(kept.idx) || !kept.entries[kept.idx]) return null;
      const account = sessionAccount();
      const isFresh = Date.now() - kept.savedAt < CsrStack.resumeLimitMs;
      const isSame = account !== "anon" && kept.account === account;
      return isFresh && isSame && kept.target === window.__AKAN_MOBILE_TARGET__?.name ? kept : null;
    } catch {
      return null;
    }
  }

  /**
   * The stack this tab had, when the entry it reopened on is the one the stack was on. Only the current and previous
   * entries are mounted at once; the rest come back dormant and mount when they are visited.
   */
  static restore(current: Location, locate: (href: string) => Location) {
    const stored = CsrStack.#stored();
    const entryId = (csrLocation.state as { akanEntryId?: string } | null)?.akanEntryId;
    const at = stored?.entries[stored.idx];
    if (!stored || !at || !entryId || at.entryId !== entryId) return null;
    try {
      if (!CsrStack.#isSameAddress(at.href, current.href)) return null;
      const locations = stored.entries.map((entry, idx) =>
        idx === stored.idx ? { ...current, entryId } : { ...locate(entry.href), entryId: entry.entryId },
      );
      const dormant = new Set(
        stored.entries.filter((_, idx) => idx < stored.idx - 1 || idx > stored.idx).map((entry) => entry.entryId),
      );
      stored.entries.forEach(({ admitted, isLaid }, idx) => {
        if (admitted) CsrGuards.restoreAdmitted(locations[idx], admitted);
        if (isLaid) CsrLaidPages.lay(locations[idx]);
      });
      return { locations, idx: stored.idx, dormant };
    } catch {
      return null;
    }
  }

  //? The entry holds the address as it was pushed, and the browser the one it made of it.
  static #isSameAddress(...hrefs: [string, string]) {
    const [kept, shown] = hrefs.map((href) => new URL(href, "http://localhost"));
    return isSamePath(kept.pathname, shown.pathname) && kept.search === shown.search && kept.hash === shown.hash;
  }

  //? An iOS WebView whose content process died reloads on its own entry, but may come back without sessionStorage.
  static #stored(): StoredStack | null {
    try {
      const stored = JSON.parse(sessionStorage.getItem(CsrStack.#storageKey) ?? "null") as StoredStack | null;
      if (!stored) return CsrStack.#kept();
      return Array.isArray(stored.entries) && Number.isInteger(stored.idx) ? stored : null;
    } catch {
      return null;
    }
  }

  static nextEntryId() {
    CsrStack.#seq += 1;
    return `${CsrStack.#session}-${CsrStack.#seq}`;
  }

  //? As many as a browser goes back over, and those ahead of them.
  static readonly #keptShares = 200;
  static readonly #shares = new Map<string, boolean>();
  /** Whether the entry is drawn in the one instance of its page (`remount: false`), by the width it was first seen at. */
  static sharesInstance({ entryId, pathRoute: { pageState } }: Location) {
    if (pageState.remount !== false || pageState.cache) return false;
    const isInPlace = pageState.transition === "none";
    if (!entryId) return isInPlace;
    const isShared = CsrStack.#shares.get(entryId) ?? isInPlace;
    keepRecent(CsrStack.#shares, entryId, isShared, CsrStack.#keptShares);
    return isShared;
  }

  /** Whether a page is drawn for `to` in the instance `from` is in, whose place it takes, at whatever width. */
  static takesInstance(from: Location, to: Location) {
    if (!to.entryId || !CsrStack.sharesInstance(from)) return false;
    keepRecent(CsrStack.#shares, to.entryId, true, CsrStack.#keptShares);
    return true;
  }

  /** What tells one entry from another, a `cache` route's all being the one page. */
  static entryKeyOf({ entryId, href, pathRoute }: Location) {
    return pathRoute.pageState.cache ? pathRoute.path : (entryId ?? href);
  }

  static keyOf(location: Location) {
    return CsrStack.sharesInstance(location) ? location.pathRoute.path : CsrStack.entryKeyOf(location);
  }

  /** Whether `to` is another address of the page on screen, drawn where that page is. */
  static #redraws(from: Location, to: Location) {
    return CsrStack.sharesInstance(to) && from.entryId !== to.entryId && CsrStack.keyOf(from) === CsrStack.keyOf(to);
  }

  /** Whether the page the stack holds for `to` has nothing left to draw, `to` being `from` with another query or not. */
  static isDrawn(from: Location, to: Location) {
    return CsrStack.wasShown(to) && (from.entryId === to.entryId || !CsrStack.sharesInstance(to));
  }

  /**
   * When `token` names another account than the one the stack's pages were drawn for, every page but the one on screen
   * is drawn again for the new account — the one under it at once, the rest when they are shown — and that one stays
   * until it is left. A token refreshed for the same account changes nothing; another server changes them all, and the
   * page on screen is left even for the same address.
   */
  static redrawFor(history: History, current: Location, token: string | null) {
    const server = CsrServer.active;
    const account = history.account ?? { token, server, generation: 0 };
    history.account = account;
    const isMoved = (account.server ?? null) !== server;
    if (!isMoved && CsrStack.#isSameAccount(account.token, token)) return false;
    history.dormant ??= new Set();
    for (const kept of [...history.locations, ...history.cachedLocationMap.values()])
      if (kept.entryId && kept.entryId !== current.entryId) history.dormant.add(kept.entryId);
    const key = CsrStack.keyOf(current);
    const kept = account.leaving && CsrStack.#isLeaving(account.leaving, current) ? account.leaving : null;
    const leaving = kept ?? { key, generation: account.generation };
    history.account = { token, server, generation: account.generation + 1, leaving };
    if (isMoved || CsrStack.sharesInstance(current)) leaving.entryId = current.entryId;
    if (!isMoved) return true;
    CsrServer.leave(current.entryId);
    return true;
  }

  //? The payload whole, but for the claims a refresh moves: the one naming the account lives in the app's own `AddData`.
  static #isSameAccount(drawnFor: string | null, token: string | null) {
    if (drawnFor === token) return true;
    const claimsOf = (jwt: string | null) => {
      if (!jwt) return null;
      try {
        const claims = decodeJwtPayload<Record<string, unknown>>(jwt);
        for (const claim of ["iat", "exp", "nbf", "jti"]) delete claims[claim];
        return claims;
      } catch {
        return null;
      }
    };
    const drawnClaims = claimsOf(drawnFor);
    return !!drawnClaims && isQueryEqual(drawnClaims, claimsOf(token));
  }

  static leave(history: History, current: Location) {
    if (history.account?.leaving && !CsrStack.#isLeaving(history.account.leaving, current))
      delete history.account.leaving;
  }

  static #isLeaving({ key, entryId }: NonNullable<CsrStackAccount["leaving"]>, location: Location) {
    return key === CsrStack.keyOf(location) && (!entryId || entryId === location.entryId);
  }

  static entriesOf(state: CsrStackState): CsrStackEntry[] {
    //? Sorted by the page's own key so it keeps its place among its siblings however its role changes.
    const placeOf = ({ key, location }: CsrStackEntry) => `${CsrStack.keyOf(location)} ${key}`;
    return [...CsrStack.#claimed(state).values()].sort((a, b) => (placeOf(a) < placeOf(b) ? -1 : 1));
  }

  /** The key a page is mounted under: of its generation, the page on screen at the last change keeping its own. */
  static #mountKeyOf({ history: { account }, phase }: CsrStackState, location: Location, pageType: CsrPageType) {
    const times = CsrStack.#anew.get(location.pathRoute.path);
    const key = `${CsrStack.keyOf(location)}${times ? ` ${times}` : ""}`;
    const { leaving } = account ?? {};
    const kept = !!leaving && CsrStack.#isLeaving(leaving, location) && (pageType === "current" || phase !== "idle");
    const generation = (kept ? leaving.generation : account?.generation) ?? 0;
    return generation ? `${generation}:${key}` : key;
  }

  /**
   * A cache route's page drawn ahead and passed over for another before it was shown stays mounted, so the work it
   * started goes on and a tap back to it finds it drawn: a cache route keeps its one page anyway once it is visited.
   */
  static keepAhead(history: History, location: Location) {
    const { path, pageState } = location.pathRoute;
    if (!pageState.cache || !location.entryId || history.cachedLocationMap.has(path)) return;
    history.cachedLocationMap.set(path, location);
    CsrStack.#ahead.add(location.entryId);
  }

  /** Mounts a page not shown yet from its start: a `cache` page, mounted under its path, would go on with its render. */
  static mountAnew({ pathRoute: { path, pageState } }: Location) {
    if (pageState.cache) CsrStack.#anew.set(path, (CsrStack.#anew.get(path) ?? 0) + 1);
  }

  /** Whether a held page has been on screen: one only drawn ahead is drawn ahead again, out of sight, until drawn. */
  static wasShown(location: Location) {
    return !location.entryId || !CsrStack.#ahead.has(location.entryId);
  }

  static shown(location: Location) {
    if (location.entryId) CsrStack.#ahead.delete(location.entryId);
  }

  static holds(state: CsrStackState, target: Location) {
    return CsrStack.#claimed(state).has(CsrStack.#mountKeyOf(state, target, "current"));
  }

  static #claimed(state: CsrStackState) {
    const { history, location, prevLocation, pendingLocation, phase } = state;
    const entries = new Map<string, CsrStackEntry>();
    //? A `cache` page visited twice is one entry, which a page kept through a change of account would mount twice.
    const claimed = new Set<string>();
    const claim = (entryLocation: Location, pageType: CsrPageType, zIndex: number) => {
      const key = CsrStack.#mountKeyOf(state, entryLocation, pageType);
      const { path, pageState } = entryLocation.pathRoute;
      if (entries.has(key) || (entryLocation.entryId && claimed.has(entryLocation.entryId))) return;
      if (pageType === "cached" && pageState.cache && claimed.has(path)) return;
      entries.set(key, { key, location: entryLocation, pageType, zIndex });
      claimed.add(path);
      if (entryLocation.entryId) claimed.add(entryLocation.entryId);
    };
    claim(location, "current", history.idx);
    //? Before the page under: a page its route keeps may be both, and stands for the entry it is drawn ahead for.
    if (pendingLocation && phase === "preparing") {
      const shared = CsrStack.#mountKeyOf(state, pendingLocation, "pending");
      const key = `${shared} ahead ${pendingLocation.entryId}`;
      if (CsrStack.#redraws(location, pendingLocation) && entries.has(shared))
        entries.set(key, { key, location: pendingLocation, pageType: "pending", zIndex: history.idx, isAhead: true });
      else claim(pendingLocation, "pending", history.idx + 1);
    }
    if (prevLocation && !CsrLaidPages.has(prevLocation)) claim(prevLocation, "prev", Math.max(history.idx - 1, 0));
    const dormant = (kept: Location) => !!kept.entryId && !!history.dormant?.has(kept.entryId);
    let retained = 0;
    for (let idx = history.idx - 1; idx >= 0 && retained < CsrStack.retainLimit; idx -= 1) {
      const kept = history.locations[idx];
      if (kept.pathRoute.pageState.cache || dormant(kept) || CsrLaidPages.has(kept)) continue;
      if (entries.has(CsrStack.#mountKeyOf(state, kept, "cached"))) continue;
      claim(kept, "cached", 0);
      retained += 1;
    }
    for (const cached of history.cachedLocationMap.values()) if (!dormant(cached)) claim(cached, "cached", 0);
    return entries;
  }
}
