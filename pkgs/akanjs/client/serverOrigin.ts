import { AkanError, getEnv, getHomeServerOrigin, getMountPath, getServerOrigin } from "akanjs/base";
import { isOwnAuthToken } from "akanjs/common";
import { ServerOrigin } from "../base/serverOrigin";
import { EarlyReadsSlot } from "../fetch/client/earlyReads";
import { secretStorage } from "./storage";
import { storedAuthTokenKeyOf } from "./storageKeys";
import { fetch } from "./useClient";

export interface SetServerOriginOption {
  /** The next launch starts on this server too; without it, the next launch starts on the home server. */
  persist?: boolean;
}

const refused = (message: string) => new AkanError("serverOriginRefused", message, { statusCode: 400 });

//? `undefined` is the server the client calls now, `null` the home server.
const switchedOf = (origin?: string | null): string | null => {
  if (origin === undefined) {
    getEnv();
    return ServerOrigin.active ?? null;
  }
  if (origin === null) return null;
  const parsed = ServerOrigin.parse(origin);
  if (!parsed) throw refused(`${origin} is no origin: an http(s) URL with no user, path, query or hash.`);
  return parsed === getHomeServerOrigin() ? null : parsed;
};

/**
 * `key` as one server's own: the server the client calls now, or `origin` (`null` for the home server). The home
 * server's is `key` itself, so a key written before the app switched servers still reads; any other is `<key>@<origin>`.
 */
export const serverKeyOf = (key: string, origin?: string | null) => ServerOrigin.keyOf(key, switchedOf(origin));

let switching: Promise<unknown> = Promise.resolve();

const switchTo = async (origin: string | null, { persist = false }: SetServerOriginOption) => {
  const env = getEnv();
  if (env.side !== "client" || env.renderMode !== "csr" || getMountPath())
    throw refused("Only a CSR page outside a host's mount calls a server of its choosing.");
  const target = switchedOf(origin);
  if (target && !ServerOrigin.isAllowed(target))
    throw refused(`${target} is not in this native target's allowedServerOrigins for ${env.environment}.`);
  if (target !== (ServerOrigin.active ?? null)) {
    const stored = await secretStorage.getItem(ServerOrigin.keyOf(storedAuthTokenKeyOf(env.appName), target));
    //? One synchronous step: nothing runs between the last server losing its token and the next getting its own.
    EarlyReadsSlot.forget(env.appName);
    ServerOrigin.active = target;
    fetch.setOrigin(getEnv().serverHttpUri);
    fetch.setJwt(stored && isOwnAuthToken(stored) ? stored : null);
    window.dispatchEvent(new CustomEvent("akan:origin", { detail: { origin: getServerOrigin() } }));
    window.dispatchEvent(new CustomEvent("akan:auth", { detail: { fromTab: false } }));
  }
  ServerOrigin.store(env.appName, persist ? target : null);
};

/**
 * Points this CSR client at another server, `null` for its home server: the one it was built or launched to call. The
 * server must match the native target's `allowedServerOrigins`. Requests, the socket, `getEnv()` and
 * `getServerOrigin()` follow; the token stays with the server it was for, and the one `setAuth` kept for the next
 * server comes back. Requests still out to the last server are abandoned, and its rooms and queued messages end with
 * its socket. Calls run one after another.
 */
export const setServerOrigin = (origin: string | null, option: SetServerOriginOption = {}): Promise<void> => {
  const run = switching.then(() => switchTo(origin, option));
  switching = run.catch(() => undefined);
  return run;
};
