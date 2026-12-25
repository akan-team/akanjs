import { getEnv, getMountPath, getServerOrigin } from "akanjs/base";
import { isOwnAuthToken } from "akanjs/common";
import { ServerOrigin } from "../base/serverOrigin";
import { EarlyReadsSlot } from "../fetch/client/earlyReads";
import { announceAuth, dropToken, getStoredAuthToken, holdToken, noteSignOut, tellTabs } from "./cookie";
import { router } from "./router";
import { serverOriginRefused, switchedOf } from "./serverKey";
import { serverMoveOptions } from "./serverMove";
import { fetch } from "./useClient";

export interface SetServerOriginOption {
  /**
   * The session on that server, so that not one call goes there without it: `null` signs out there. Without it, the
   * token kept for that server comes back.
   */
  jwt?: string | null;
  /** With `jwt: null`: the session there ended by itself, so the form drafts of its person wait as with `resetAuth`. */
  sessionEnded?: boolean;
  /**
   * The page to open there, in place of the one on screen. The page on screen is on its way out as the server changes, so
   * nothing draws it again for a server it was not made for.
   */
  href?: string;
  /** The next launch starts on this server too; without it, the next launch starts on the home server. */
  persist?: boolean;
}

let switching: Promise<unknown> = Promise.resolve();

const switchTo = async (origin: string | null, option: SetServerOriginOption) => {
  const { jwt, sessionEnded = false, href, persist = false } = option;
  const env = getEnv();
  if (env.side !== "client" || env.renderMode !== "csr" || getMountPath())
    throw serverOriginRefused("Only a CSR page outside a host's mount calls a server of its choosing.");
  const target = switchedOf(origin);
  if (target && !ServerOrigin.isAllowed(target))
    throw serverOriginRefused(`${target} is not in this native target's allowedServerOrigins for ${env.environment}.`);
  if (typeof jwt === "string" && !isOwnAuthToken(jwt))
    throw serverOriginRefused("`jwt` is no token of this app and environment: `null` signs out there.");
  const isMoved = target !== (ServerOrigin.active ?? null);
  const stored = isMoved && jwt === undefined ? await getStoredAuthToken(target) : undefined;
  let kept: Promise<unknown> | null = null;
  //? One synchronous step: nothing runs between the last server losing its token and the next getting its own.
  const change = () => {
    if (isMoved) {
      EarlyReadsSlot.forget(env.appName);
      ServerOrigin.active = target;
      fetch.setOrigin(getEnv().serverHttpUri);
      if (jwt === undefined) fetch.setJwt(stored && isOwnAuthToken(stored) ? stored : null);
    }
    if (jwt) kept = holdToken({ jwt });
    else if (jwt === null) {
      if (!sessionEnded) noteSignOut();
      kept = dropToken();
    }
    ServerOrigin.store(env.appName, persist ? target : null);
  };
  const tell = () => {
    if (isMoved) window.dispatchEvent(new CustomEvent("akan:origin", { detail: { origin: getServerOrigin() } }));
    if (isMoved || jwt !== undefined) announceAuth();
  };
  if (href !== undefined) await openWith(href, { change, tell });
  else {
    change();
    tell();
  }
  if (jwt !== undefined) await tellTabs(kept);
};

const openWith = async (href: string, { change, tell }: { change: () => void; tell: () => void }) => {
  //? A task later, as any `replace` begins: two pages whose guards open each other are counted by the task.
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise<void>((resolve, reject) => {
    const told = () => {
      tell();
      resolve();
    };
    router.replace(href, serverMoveOptions({ change, tell: told }));
    //? Refused by a navigation guard, or passed over for a newer move while one decided: the server stays as well.
    router
      .navigation()
      .then(() => reject(serverOriginRefused(`Another move took the place of the one to ${href}.`)), reject);
  });
};

/**
 * Points this CSR client at another server, `null` for its home server: the one it was built or launched to call. The
 * server must match the native target's `allowedServerOrigins`. Requests, the socket, `getEnv()` and
 * `getServerOrigin()` follow; the token stays with the server it was for, and the one `setAuth` kept for the next
 * server comes back unless `jwt` names another. Requests still out to the last server are abandoned, and its rooms and
 * queued messages end with its socket. Calls run one after another.
 *
 * To sign in on another server, get the session first, with the call's own `origin`, and change everything at once:
 * `setServerOrigin(origin, { jwt, href: "/inbox" })`. It resolves as the move begins, not once the page is drawn, so a
 * route guard may await it.
 */
export const setServerOrigin = (origin: string | null, option: SetServerOriginOption = {}): Promise<void> => {
  const run = switching.then(() => switchTo(origin, option));
  switching = run.catch(() => undefined);
  return run;
};
