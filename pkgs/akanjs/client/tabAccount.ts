import { isOwnAuthToken, Logger } from "akanjs/common";
import { EarlyReadsSlot } from "../fetch/client/earlyReads";
import { announceAuth, getStoredAuthToken, heldToken, isCsrClient, readCookieSession, reopenSocket } from "./cookie";
import { identityOf } from "./sessionIdentity";
import { fetch } from "./useClient";

/** Takes over the account another tab of the origin moved to; whether it is another one than this tab acted for. */
export const adoptTabAccount = async (appName: string, actingToken: string | undefined): Promise<boolean> => {
  const before = identityOf(actingToken);
  try {
    const token = (isCsrClient() ? await getStoredAuthToken() : undefined) || readCookieSession();
    fetch.setJwt(token && isOwnAuthToken(token) ? token : null);
  } catch (error) {
    Logger.warn(`The account another tab changed could not be read: ${String(error)}`);
    return false;
  }
  if (identityOf(heldToken()) === before) return false;
  EarlyReadsSlot.forget(appName);
  announceAuth({ fromTab: true });
  reopenSocket();
  return true;
};
