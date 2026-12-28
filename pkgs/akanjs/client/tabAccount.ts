import { isOwnAuthToken, Logger, websocketCredentialContract } from "akanjs/common";
import { EarlyReadsSlot } from "../fetch/client/earlyReads";
import { grown } from "../fetch/client/growingPause";
import {
  announceAuth,
  type FollowingSocket,
  getSessionClaims,
  getStoredAuthToken,
  heldToken,
  isCsrClient,
  readCookieSession,
  reopenSocket,
  sentAuthToken,
} from "./cookie";
import { accountOf } from "./sessionIdentity";
import { fetch } from "./useClient";

const hasEnded = (claims: string | undefined) => {
  const endsAt = claims ? websocketCredentialContract.expiresAtOf(claims) : 0;
  return endsAt !== null && endsAt <= Date.now();
};

/**
 * Takes over the account another tab of the origin moved to; whether it is another one than this tab acted for. While
 * the socket is not to be opened again for the same one, `adoptLater` runs once instead, after the pause.
 */
export const adoptTabAccount = async (
  appName: string,
  actingToken: string | undefined,
  socket: FollowingSocket,
  adoptLater: () => void,
): Promise<boolean> => {
  const before = accountOf(actingToken);
  const claims = getSessionClaims();
  if (claims && accountOf(claims) === before) {
    if (!fetch.ws?.awaitsRooms) Object.assign(socket, { pauseMs: 0, until: 0 });
    const waitMs = socket.until - performance.now();
    if (waitMs > 0) {
      //? A token sent meanwhile stays too: the server would take back the rooms of a socket that is to stay open.
      socket.later ??= setTimeout(() => {
        socket.later = undefined;
        adoptLater();
      }, waitMs);
      return false;
    }
  }
  const wasSentToken = !!sentAuthToken();
  try {
    const token = (isCsrClient() ? await getStoredAuthToken() : undefined) || readCookieSession();
    fetch.setJwt(token && isOwnAuthToken(token) ? token : null);
  } catch (error) {
    Logger.warn(`The account another tab changed could not be read: ${String(error)}`);
    return false;
  }
  if (accountOf(heldToken()) === before) {
    const { ws } = fetch;
    //? A socket is given a session only the server holds at its handshake. One given a session that still runs, and whose
    //? rooms are all accepted, keeps it until the server ends it; the `null` in place of a token has the server drop it.
    const hasDroppedToken = wasSentToken && !sentAuthToken() && ws?.state === "open";
    const isOutrun = hasEnded(socket.claims) && !hasEnded(claims);
    const isOutdated = socket.claims !== claims && (isOutrun || ws?.awaitsRooms);
    const isUp = ws?.state === "open" || ws?.state === "connecting";
    if (claims && isUp && (hasDroppedToken || isOutdated)) {
      Object.assign(socket, grown(socket));
      reopenSocket();
    }
    return false;
  }
  Object.assign(socket, { pauseMs: 0, until: 0 });
  EarlyReadsSlot.forget(appName);
  announceAuth({ fromTab: true });
  reopenSocket();
  return true;
};
