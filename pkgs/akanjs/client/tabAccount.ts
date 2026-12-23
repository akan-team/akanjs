import { isOwnAuthToken, Logger } from "akanjs/common";
import type { CookieSession } from "./cookie";
import { identityOf } from "./sessionIdentity";
import { fetch } from "./useClient";

/** Takes over the account another tab of the origin moved to; whether it is another one than this tab acted for. */
export const adoptTabAccount = async (session: CookieSession): Promise<boolean> => {
  const before = identityOf(session.acting());
  try {
    const token = (await session.stored()) || session.inCookie();
    fetch.setJwt(token && isOwnAuthToken(token) ? token : null);
  } catch (error) {
    Logger.warn(`The account another tab changed could not be read: ${String(error)}`);
    return false;
  }
  if (identityOf(session.held()) === before) return false;
  session.announce();
  session.reopen();
  return true;
};
