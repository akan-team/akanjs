import { getEnv } from "akanjs/base";
import {
  authTokenKey,
  bearerTokenOf,
  type CookieEntry,
  CookieJar,
  decodeJwtPayload,
  isOwnAuthToken,
  legacyAuthTokenKey,
  Logger,
  readSessionToken,
  retiredAuthTokenKeys,
  type SessionCookieDuplicate,
  SessionCookies,
  websocketCredentialContract,
} from "akanjs/common";
import type { Account } from "akanjs/fetch";
import { cookieJar as serverCookieJar, headers as serverHeaders, SessionCookie } from "akanjs/fetch";
import { pageStorage, readPageCookies, writePageCookie } from "../common/pageStorage";
import { havePeopleMoved, signedInPeople } from "../common/signedInPeople";
import { EarlyReadsSlot } from "../fetch/client/earlyReads";
import type { GrowingPause } from "../fetch/client/growingPause";
import { isClientRuntimeRegistered, waitingJwt } from "./clientRuntime";
import { hasPassedOn, lastSignedIn, noteShownFor, noteSignedIn } from "./pagePeople";
import { serverKeyOf } from "./serverKey";
import { secretStorage } from "./storage";
import { documentsDatabase, signedOutKeyOf, signOutsKeyOf, storedAuthTokenKeyOf } from "./storageKeys";
import { fetch } from "./useClient";

interface CookieOptions {
  path?: string;
  sameSite?: "strict" | "lax" | "none";
  /** On by default, except on a plain-http page. */
  secure?: boolean;
  /** Seconds the cookie is kept, zero or less to drop it; without it, until the browser closes. */
  maxAge?: number;
}

export const isCsrClient = () => {
  const env = getEnv();
  return env.side === "client" && env.renderMode === "csr";
};

// WKWebView keeps no cookies for the native shell's custom-scheme page (`app://localhost`), so it keeps a jar in storage.
const storedCookiesKey = "akan:cookies";
//? Beside the jar, not in it: a bundle from before `maxAge` still reads every value there as the cookie's own.
const storedCookieExpiriesKey = "akan:cookie-expiries";
const pageLocation = () => (globalThis as { location?: Location }).location;
const pageKeepsCookies = () => pageLocation()?.protocol !== "app:";
//? Safari drops a `Secure` cookie a plain-http page writes, `localhost` included, and says nothing. These two need it.
const needsSecure = (key: string, sameSite: string) => sameSite === "none" || /^__(Host|Secure)-/.test(key);
const isPlainHttp = () => pageLocation()?.protocol === "http:";
const readStoredRecord = <Value>(key: string): Record<string, Value> => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, Value>;
  } catch {
    return {};
  }
};
const readStoredCookies = (): Record<string, string> => {
  const expiries = readStoredRecord<number>(storedCookieExpiriesKey);
  const now = Date.now();
  return Object.fromEntries(
    Object.entries(readStoredRecord<string>(storedCookiesKey)).filter(
      ([name]) => !((expiries[name] ?? now + 1) <= now),
    ),
  );
};
const writeStoredCookies = (stored: Record<string, string>) => {
  localStorage.setItem(storedCookiesKey, JSON.stringify(stored));
};
const keepStoredCookieFor = (key: string, maxAge?: number) => {
  const { [key]: replaced, ...expiries } = readStoredRecord<number>(storedCookieExpiriesKey);
  if (maxAge === undefined && replaced === undefined) return;
  const kept = maxAge === undefined ? expiries : { ...expiries, [key]: Date.now() + maxAge * 1000 };
  localStorage.setItem(storedCookieExpiriesKey, JSON.stringify(kept));
};
//? Readers percent-decode: escape what a raw write loses, but keep a `%XX` callers pre-encoded (SSO redirect paths).
const encodeCookieValue = (value: string) =>
  value.replace(/[\s\p{Cc};,"\\]|%(?![0-9A-Fa-f]{2})/gu, (char) => encodeURIComponent(char));

/** Every cookie this page or request holds, a name sent more than once included. */
export const cookieJar = (): CookieJar => {
  if (getEnv().side === "server") return serverCookieJar();
  if (!pageKeepsCookies())
    return CookieJar.parse(
      Object.entries(readStoredCookies())
        .map(([name, value]) => `${name}=${value}`)
        .join("; "),
    );
  return CookieJar.parse(readPageCookies());
};

/** Names held exactly once; a duplicated name is left out. */
export const cookies = (): Map<string, CookieEntry> => cookieJar().toMap();

export const setCookie = (
  key: string,
  value: string,
  { path = "/", sameSite = "lax", secure = !isPlainHttp() || needsSecure(key, sameSite), maxAge }: CookieOptions = {},
) => {
  if (getEnv().side === "server") return;
  const cookieValue = encodeCookieValue(value);
  //? A browser ignores a Max-Age that is not a whole number, which would leave the cookie for the session.
  const seconds = maxAge !== undefined && Number.isFinite(maxAge) ? Math.trunc(maxAge) : undefined;
  if (!pageKeepsCookies()) {
    keepStoredCookieFor(key, seconds);
    writeStoredCookies({ ...readStoredCookies(), [key]: cookieValue });
    return;
  }
  const pathAttr = path ? `; path=${path}` : "";
  const maxAgeAttr = seconds !== undefined ? `; Max-Age=${seconds}` : "";
  const secureAttr = secure ? "; Secure" : "";
  writePageCookie(`${key}=${cookieValue}${pathAttr}${maxAgeAttr}; SameSite=${sameSite}${secureAttr}`);
};

/** `undefined` for a name held more than once, as for one never set. */
export const getCookie = (key: string): string | undefined => cookieJar().read(key).value;

export const removeCookie = (key: string, options: { path: string } = { path: "/" }) => {
  // Nothing to do on the server: the response is what carries a Set-Cookie, and this helper has no hold on it.
  if (getEnv().side === "server") return;
  if (!pageKeepsCookies()) {
    const { [key]: _removed, ...rest } = readStoredCookies();
    writeStoredCookies(rest);
    return;
  }
  //? A browser drops a `__Host-` / `__Secure-` write without Secure, the deletion included.
  const secureAttr = /^__(Host|Secure)-/.test(key) ? " Secure;" : "";
  writePageCookie(`${key}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=${options.path};${secureAttr}`);
};
export const headers = (): Map<string, string> => {
  if (getEnv().side !== "server") return new Map();
  return serverHeaders();
};

export const getHeader = (key: string): string | undefined => {
  return headers().get(key);
};

export { authTokenKey };

export const sentAuthToken = (): string | undefined => {
  try {
    return (fetch.instance as { jwt?: string | null } | undefined)?.jwt ?? undefined;
  } catch {
    // No client runtime is registered yet, so nothing has been sent.
    return waitingJwt();
  }
};

/** The session's claims from its readable cookie: a JWT without its signature, so never a credential. */
export const getSessionClaims = (): string | undefined =>
  isCsrClient() ? undefined : cookieJar().read(SessionCookie.claimsKey()).value || undefined;

const serverHoldsSession = () => getEnv().side !== "server" && !!getSessionClaims();

/** The auth token this app holds: on a CSR client the one `fetch` sends first, since a native shell's page keeps no
 * session cookie; then the app-scoped cookie, unless it is held more than once; then, while the server holds the
 * session where no script reads it, the token this page was handed at sign-in, if any. */
export const getAuthToken = (): string | undefined =>
  (isCsrClient() ? sentAuthToken() : undefined) ??
  readSessionToken(cookieJar()).token ??
  (serverHoldsSession() ? sentAuthToken() : undefined);

/**
 * The auth token this app holds in client storage — the OS credential store in a native app, localStorage elsewhere —
 * for the server it calls now, or for `origin` (`null`, its home server).
 */
export const getStoredAuthToken = async (origin?: string | null): Promise<string | undefined> =>
  (await secretStorage.getItem(storedAuthTokenKey(origin))) ?? undefined;

/** Forgets the token kept for `origin` (`null`, the home server): signs out of a server the app has switched away from. */
export const clearStoredAuthToken = async (origin?: string | null) => {
  await secretStorage.removeItem(storedAuthTokenKey(origin));
};

const storedAuthTokenKey = (origin?: string | null) => serverKeyOf(storedAuthTokenKeyOf(getEnv().appName), origin);

/** The current JWT's account when minted for this app and environment. Reads only the two credentials the server
 * honours — the app-scoped auth cookie (a CSR client's bearer token) and `Authorization: Bearer` — so the two never
 * disagree on who is signed in. */
export const getAccount = <AddData = unknown>(): Account<AddData> => {
  const defaultAccount = { appName: getEnv().appName, environment: getEnv().environment } as Account<AddData>;
  //? An MCP view holds no token: the host relays its calls, and the server handed the view the caller's claims.
  const embedded = globalThis.__AKAN_EMBED__;
  if (embedded)
    return embedded.account ? ({ ...defaultAccount, ...embedded.account } as Account<AddData>) : defaultAccount;
  const jwt = getAuthToken() ?? bearerTokenOf(getHeader("authorization")) ?? getSessionClaims();
  return jwt && isOwnAuthToken(jwt) ? decodeJwtPayload<Account<AddData>>(jwt) : defaultAccount;
};
/** @internal */
export interface GetOption {
  unauthorize: string;
}
interface SetAuthOption {
  jwt?: string | null;
}
export interface AuthEventDetail {
  /** Another tab moved this one to another account, or signed it out: its stores still hold the records of the one before. */
  fromTab: boolean;
  /** The person signed out. Without it nobody is signed in because the session ended by itself. */
  signedOut?: boolean;
}
/** `signedInPeople` of the jar that a page is asked for with, and the `signOutsKeyOf` count by then. */
export interface PageAsker {
  people: string | null;
  signOuts: number;
  /** Whether the tab, and not a cookie of the answer, has moved to somebody else by now, or signed them out. */
  isFormers: () => boolean;
}
declare global {
  interface WindowEventMap {
    "akan:auth": CustomEvent<AuthEventDetail>;
  }
  /** Called by the RSC client, a bundle of its own, as it asks for a page. */
  var __AKAN_PAGE_ASKED__: (() => PageAsker) | undefined;
  /** Called by it once the server answered: its cookies are in the jar. `asker` is of an answer that is to be shown. */
  var __AKAN_PAGE_ANSWERED__: ((asker?: PageAsker) => void) | undefined;
  /** `signedInPeople` of the session that this document was asked for with, and the `signOutsKeyOf` count sent with it. */
  var __AKAN_DRAWN_FOR__: string | undefined;
  var __AKAN_SIGN_OUTS__: number | undefined;
}
//? Kept, not read back when needed: another tab's sign-out has already changed the cookies this tab would read.
let actingToken: string | undefined;
let actingSince = 0;
let isSigningOut = false;
//? A page that no server drew has a session of its own, which none of these sign-outs ends.
const signOuts = () => (isCsrClient() ? 0 : Number(getCookie(signOutsKeyOf(getEnv().appName))) || 0);
export const heldToken = () => getAuthToken() ?? getSessionClaims();
const actAsHeld = (hasSignedOut?: boolean) => {
  actingToken = heldToken();
  actingSince = signOuts();
  if (actingToken || hasSignedOut) noteSignedIn(signedInPeople(actingToken));
};
export const announceAuth = (detail: AuthEventDetail = { fromTab: false }) => {
  if (typeof window === "undefined") return;
  const signedOut = isSigningOut;
  actAsHeld(signedOut || (detail.fromTab && signOuts() > actingSince));
  isSigningOut = false;
  window.dispatchEvent(new CustomEvent("akan:auth", { detail: { ...detail, ...(signedOut ? { signedOut } : {}) } }));
};
//? A socket authenticates at its handshake, so one opened before the server set the session cookies stays signed out.
export const reopenSocket = () => {
  const { ws } = fetch;
  if (ws?.state === "open" || ws?.state === "connecting") ws.connect?.({ fresh: true });
};
/** Sets the active auth token on fetch, then keeps it where the next launch finds it: client storage on a CSR client,
 * the session cookie elsewhere unless the server already holds it there (`SessionCookie.issue`). An answer with no
 * token beside a session the server holds is a cookie-only session: fetch sends no token and the socket reconnects. */
export const setAuth = ({ jwt }: SetAuthOption = {}) => {
  if (!jwt && !serverHoldsSession()) noteSignOut();
  void tellTabs(holdAuth({ jwt }));
};

const holdAuth = ({ jwt }: SetAuthOption) => {
  const kept = holdToken({ jwt });
  announceAuth();
  return kept;
};

/** `setAuth` without its announcement and what it tells other tabs, for a step that has more to change first. */
export const holdToken = ({ jwt }: SetAuthOption) => {
  const token = jwt ?? "";
  const cookieOnly = !token && serverHoldsSession();
  fetch.setJwt(cookieOnly ? null : token);
  // A CSR client authenticates with the bearer header alone; a cookie copy would only leave the token in a jar.
  const kept = isCsrClient() ? secretStorage.setItem(storedAuthTokenKey(), token) : null;
  if (!kept) {
    //? Security: a page that sends the cookie needs no copy in localStorage, which outlives the session and any sign-out.
    void secretStorage.removeItem(storedAuthTokenKey());
    if (!serverHoldsSession()) {
      setCookie(authTokenKey(), token);
      //? No script writes over a cookie the server keeps from it: a sign-out just before took the readable twin alone.
      if (token && !cookieJar().has(authTokenKey()))
        setCookie(SessionCookie.claimsKey(), SessionCookie.claimsOf(token));
    }
  }
  // Jars written before the key was scoped or prefixed still hold it under an older name.
  for (const key of retiredAuthTokenKeys()) removeCookie(key);
  void secretStorage.removeItem(legacyAuthTokenKey);
  if (cookieOnly) reopenSocket();
  return kept;
};

interface ResetAuthOption {
  /** The session ended by itself: the form drafts of its person wait on the device until they sign in again. */
  sessionEnded?: boolean;
}

interface InitAuthOption {
  jwt?: string;
}

const sweepDocumentCookies = (duplicates: SessionCookieDuplicate[]) => {
  const { hostname = "", pathname = "/" } = pageLocation() ?? {};
  //? Only a Set-Cookie naming the parent Domain deletes its copy.
  for (const entry of SessionCookies.sweepOf(duplicates, hostname, pathname)) writePageCookie(entry);
};

// `null` when copies of the session cookie outlive the sweep: a host-only copy cannot be told from a planted one.
export const readCookieSession = (): string | null | undefined => {
  const first = readSessionToken(cookieJar());
  if (!first.duplicate) return first.token;
  SessionCookies.report([first.duplicate], pageLocation()?.host ?? "");
  sweepDocumentCookies([first.duplicate]);
  const second = readSessionToken(cookieJar());
  return second.duplicate ? null : second.token;
};

const expireRetiredCookies = () => {
  const jar = cookieJar();
  for (const key of retiredAuthTokenKeys()) if (jar.has(key)) removeCookie(key);
};

export const initAuth = ({ jwt }: InitAuthOption = {}) => {
  expireRetiredCookies();
  const sent = jwt ?? (isCsrClient() ? sentAuthToken() : undefined);
  const token = sent ?? readCookieSession();
  if (token === null) {
    fetch.setJwt(null);
    return;
  }
  if (token && !isOwnAuthToken(token)) {
    // A neighbouring app's token decodes fine and fails every guard: adopting it would trade our credential for a 401.
    Logger.warn("JWT ignored: it was minted for another app or environment");
    if (!jwt) dropAuth();
    return;
  }
  if (token && sent) void holdAuth({ jwt: token });
  else if (token) {
    //? Not written back: rewriting a parent-domain copy as host-only would keep it after its writer clears it.
    fetch.setJwt(token);
    announceAuth();
  } else actAsHeld();
  // Whether, never which: a record at this level reaches the rotating log file and every live subscriber.
  Logger.verbose(`JWT ${token ? "restored" : "not found"}`);
};

const dropAuth = () => {
  const forgotten = dropToken();
  announceAuth();
  return forgotten;
};

/** `resetAuth` without its announcement and what it tells other tabs. */
export const dropToken = () => {
  const heldByServer = serverHoldsSession();
  fetch.setJwt(null);
  removeCookie(authTokenKey());
  removeCookie(SessionCookie.claimsKey());
  for (const key of retiredAuthTokenKeys()) removeCookie(key);
  const forgotten = secretStorage.removeItem(storedAuthTokenKey());
  void secretStorage.removeItem(legacyAuthTokenKey);
  EarlyReadsSlot.forget(getEnv().appName);
  //? No token was sent over such a socket: its handshake carried the cookie, which `setJwt` has nothing to take back.
  if (heldByServer) reopenSocket();
  return forgotten;
};

/** Signs this browser out, every open tab of the origin included; an HttpOnly session the server holds ends only with
 * `SessionCookie.expire`, so call this after the server's answer. */
export const resetAuth = ({ sessionEnded = false }: ResetAuthOption = {}) => {
  if (!sessionEnded) noteSignOut();
  void tellTabs(dropAuth());
};

/** Has the form drafts and the kept files of whoever was signed in cleared, for a step that signs out without `resetAuth`. */
export const noteSignOut = () => {
  if (typeof window === "undefined") return;
  isSigningOut = true;
  if (!isCsrClient()) setCookie(signOutsKeyOf(getEnv().appName), String(signOuts() + 1));
  try {
    localStorage.setItem(signedOutKeyOf(getEnv().appName), "1");
    //? Security: a kept handle opens a file of theirs. Deleted by name, as the page they sign out on may not have loaded
    //? the plugin.
    window.indexedDB?.deleteDatabase(documentsDatabase);
  } catch {
    //? A page refused storage keeps nothing to clear.
  }
};

const tabsKey = () => `akan:account:${storedAuthTokenKey()}`;
const foundKey = () => `akan:found:${storedAuthTokenKey()}`;
//? A `storage` event rather than a `BroadcastChannel`, which keeps a page out of the back/forward cache.
const ringTabs = (key: string, tidings = "1") => {
  localStorage.setItem(key, tidings);
  localStorage.removeItem(key);
};
//? Of a page that is the first of its tab, and so cannot say that nobody was signed in before, unless a tab noted it.
const unsureTidings = "unsure";
const nobodyKey = () => `akan:nobody:${storedAuthTokenKey()}`;
/** For a tab that hears no ring, new or on its way over a sign-in page: whether another one shows nobody. */
const noteNobody = (isNobody: boolean) => {
  if (isNobody) localStorage.setItem(nobodyKey(), "1");
  else localStorage.removeItem(nobodyKey());
};
const isNobodyNoted = () => {
  try {
    return !!localStorage.getItem(nobodyKey());
  } catch {
    //? A damaged store throws as it is read, where `localStorage` itself did not.
    return false;
  }
};
const ownKey = () => `akan:acts-for:${storedAuthTokenKey()}`;
/** Whom this tab last knew to be signed in: empty for nobody, `null` where it shows its first page. */
const ownPeople = () => pageStorage("sessionStorage")?.getItem(ownKey()) ?? null;
//? Security: in the tab's own storage, as a device that several people use must not say who was signed in before.
const keepOwn = (people: string | null) => {
  if (isCsrClient()) return;
  try {
    if (people === null) pageStorage("sessionStorage")?.removeItem(ownKey());
    else pageStorage("sessionStorage")?.setItem(ownKey(), people);
  } catch {
    //? A page that keeps nothing tells the other tabs as the first of its tab does.
  }
};
const peopleInJar = () => {
  const jar = cookieJar();
  //? Of two copies none counts, which leaves whom they name unknown rather than nobody signed in.
  if ([SessionCookie.claimsKey(), authTokenKey()].some((key) => jar.read(key).count > 1)) return null;
  //? The claims first: a token the page was handed beside them stays as the server renews the session.
  return signedInPeople(getSessionClaims() ?? heldToken());
};
/**
 * Whether a page of `before` is another person's by now, `since` being the sign-outs there had been by then. A session that
 * is gone without one may have ended by itself, or be where no script reads it: that is no move.
 */
const isMovedFrom = (before: string | null, since: number) => {
  const now = peopleInJar();
  if (now === "") return !!before && signOuts() > since;
  return before === "" ? !!now : havePeopleMoved(before, now);
};

//? Told once the token is stored, since the tab hearing it reads the store.
export const tellTabs = async (stored: Promise<unknown> | null) => {
  //? The page moved the account itself, maybe before it began to follow the others: whom it was drawn for tells nothing.
  globalThis.__AKAN_DRAWN_FOR__ = undefined;
  try {
    await stored;
    const people = peopleInJar();
    keepOwn(people);
    ringTabs(tabsKey());
    if (!isCsrClient()) noteNobody(people === "");
  } catch {
    //? A page refused storage shares none with another tab.
  }
};

//? No tab is told of a move by redirect: the page it leads to finds whom, or that nobody, is signed in by now.
const tellFound = () => {
  const [before, people] = [ownPeople(), isCsrClient() ? null : peopleInJar()];
  const isNobodyShown = isNobodyNoted();
  if (people === null || (people === before && !(people && isNobodyShown))) return;
  keepOwn(people);
  try {
    noteNobody(!people);
    if (people || before !== null) ringTabs(foundKey(), before === null && !isNobodyShown ? unsureTidings : undefined);
  } catch {
    //? A page refused storage shares none with another tab.
  }
};

/**
 * What tells a tab of another account, where no other tab moved it: whom the server drew the page for, as it starts or as
 * Back shows it `kept`; what a page `found` that a redirect led to; or the session that the server renewed with an answer.
 */
export type TabMove = "drawn" | "kept" | "found" | "renewed";

/** The socket of a tab that follows the others, which open it again at the first renewal, then after a pause. */
export interface FollowingSocket extends GrowingPause {
  /** Of the session cookie that its last handshake carried. */
  claims: string | undefined;
  later?: ReturnType<typeof setTimeout>;
}

const isSocketUp = () => {
  const state = isClientRuntimeRegistered() ? fetch.ws?.state : undefined;
  return state === "open" || state === "connecting";
};

/** Whether a token has ended by the device's clock; true of none at all. */
export const hasEnded = (jwt: string | undefined) => {
  const endsAt = jwt ? websocketCredentialContract.expiresAtOf(jwt) : 0;
  return endsAt !== null && endsAt <= Date.now();
};

/** Follows the account of the origin's other tabs; `onMoved` runs once `fetch` and the socket act for the new one. */
export const followTabAccount = (onMoved: () => void): (() => void) => {
  const socket: FollowingSocket = { claims: getSessionClaims(), pauseMs: 0, until: 0 };
  //? A CSR page can boot before its app client registers, and is sent no session cookie to note.
  if (isClientRuntimeRegistered())
    fetch.ws?.configure?.({
      onHandshake: () => {
        socket.claims = getSessionClaims();
      },
    });
  const { __AKAN_DRAWN_FOR__: drawnFor } = globalThis;
  globalThis.__AKAN_DRAWN_FOR__ = undefined;
  let shown: string | null | undefined = drawnFor;
  noteShownFor(shown);
  let shownSince = globalThis.__AKAN_SIGN_OUTS__ ?? 0;
  let takenOver: string | null = null;
  //? Loaded when a tab first tells: most pages close without one.
  const adopt = (by?: TabMove) =>
    void import("./tabAccount")
      .then(
        ({ adoptTabAccount }) => adoptTabAccount(getEnv().appName, actingToken, socket, () => adopt(by), by),
        () => false,
      )
      .then((moved) => {
        if (!moved) return;
        takenOver = by === "drawn" || by === "found" ? signedInPeople(actingToken) : null;
        onMoved();
      });
  const look = (isSure = true) => {
    const acting = signedInPeople(actingToken);
    //? Where nobody signed out, the person of this tab may be back whose session had ended by itself.
    if (!isSure && !acting && lastSignedIn() !== "") return;
    //? Whoever a redirect signed in may be signed out by one: a tab that was told of the first in no other way goes back.
    if (isMovedFrom(acting, actingSince) || (acting && acting === takenOver && peopleInJar() === "")) adopt("found");
  };
  const isOfFormer = () => !!shown && isMovedFrom(shown, shownSince);
  const hear = (event: StorageEvent | PageTransitionEvent) => {
    //? A page in the back/forward cache is sent no storage event while it is away.
    if ("persisted" in event) {
      if (!event.persisted) return;
      adopt(isOfFormer() ? "kept" : undefined);
    } else if (event.newValue && event.key === tabsKey()) adopt();
    else if (event.newValue && event.key === foundKey()) look(event.newValue !== unsureTidings);
    else return;
    keepOwn(peopleInJar());
  };
  //? The server may renew the session as it renders a page, by a Set-Cookie that no script is told of.
  const hearAnswer = (asker?: PageAsker) => {
    shown = peopleInJar();
    shownSince = signOuts();
    //? Somebody else may be signed in since it was asked for. Where nobody was, it is of whomever the server renewed.
    const isLate = !!asker?.people && isMovedFrom(asker.people, asker.signOuts);
    noteShownFor(isLate ? asker.people : shown);
    const sent = sentAuthToken();
    //? A tab that sends no token and has no socket acts by the cookies alone, so nothing of its own can have ended.
    if (!sent && !isSocketUp()) return;
    if (hasEnded(sent ?? socket.claims) && !hasEnded(getSessionClaims())) adopt("renewed");
  };
  globalThis.__AKAN_PAGE_ASKED__ = () => {
    const acting = signedInPeople(actingToken);
    const isFormers = () => hasPassedOn(acting, signedInPeople(actingToken));
    return { people: peopleInJar(), signOuts: signOuts(), isFormers };
  };
  globalThis.__AKAN_PAGE_ANSWERED__ = hearAnswer;
  if (isOfFormer()) adopt("drawn");
  tellFound();
  //? A page drawn ahead is told of what other tabs stored only once it is shown, if at all.
  if ((document as { prerendering?: boolean }).prerendering)
    document.addEventListener("prerenderingchange", () => look(), { once: true });
  window.addEventListener("storage", hear);
  window.addEventListener("pageshow", hear);
  return () => {
    clearTimeout(socket.later);
    if (globalThis.__AKAN_PAGE_ANSWERED__ === hearAnswer) globalThis.__AKAN_PAGE_ANSWERED__ = undefined;
    window.removeEventListener("storage", hear);
    window.removeEventListener("pageshow", hear);
  };
};
