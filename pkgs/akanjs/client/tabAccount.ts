import { isOwnAuthToken, Logger } from "akanjs/common";
import { EarlyReadsSlot } from "../fetch/client/earlyReads";
import {
  announceAuth,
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

/** Takes over the account another tab of the origin moved to; whether it is another one than this tab acted for. */
export const adoptTabAccount = async (appName: string, actingToken: string | undefined): Promise<boolean> => {
  const before = accountOf(actingToken);
  const wasSentToken = !!sentAuthToken();
  try {
    const token = (isCsrClient() ? await getStoredAuthToken() : undefined) || readCookieSession();
    fetch.setJwt(token && isOwnAuthToken(token) ? token : null);
  } catch (error) {
    Logger.warn(`The account another tab changed could not be read: ${String(error)}`);
    return false;
  }
  if (accountOf(heldToken()) === before) {
    //? A socket is given a session only the server holds at its handshake. One whose rooms are all accepted keeps the
    //? cookie it has until the server ends it; the `null` in place of a token has just had the server drop it.
    const hasDroppedToken = wasSentToken && !sentAuthToken();
    if (getSessionClaims() && (hasDroppedToken || fetch.ws?.awaitsRooms)) reopenSocket();
    return false;
  }
  EarlyReadsSlot.forget(appName);
  announceAuth({ fromTab: true });
  reopenSocket();
  return true;
};
