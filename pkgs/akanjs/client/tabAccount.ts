import { isOwnAuthToken, Logger } from "akanjs/common";
import { signedInPeople } from "../common/signedInPeople";
import { EarlyReadsSlot } from "../fetch/client/earlyReads";
import { grown } from "../fetch/client/growingPause";
import {
  announceAuth,
  type FollowingSocket,
  getSessionClaims,
  getStoredAuthToken,
  hasEnded,
  heldToken,
  isCsrClient,
  readCookieSession,
  reopenSocket,
  sentAuthToken,
  type TabMove,
} from "./cookie";
import { accountOf, markOf, ownerOf } from "./sessionIdentity";
import { fetch } from "./useClient";

/** Whose session the server renews: neither its `sid` nor a role counts, also where no usual claim names the person. */
const holderOf = (jwt: string | undefined) =>
  signedInPeople(jwt) === null
    ? markOf(jwt, ({ memberId, member_id, email }) => memberId ?? member_id ?? email ?? ownerOf(jwt))
    : ownerOf(jwt);

/**
 * Takes over the account another tab of the origin moved to; whether it is another one than this tab acted for. While
 * the socket is not to be opened again for the same one, `adoptLater` runs once instead, after the pause. A page drawn for
 * another one may act for this one already.
 */
export const adoptTabAccount = async (
  appName: string,
  actingToken: string | undefined,
  socket: FollowingSocket,
  adoptLater: () => void,
  by?: TabMove,
): Promise<boolean> => {
  const nameOf = by === "renewed" ? holderOf : accountOf;
  const before = nameOf(actingToken);
  const isSame = (jwt: string | undefined) => by !== "drawn" && by !== "kept" && nameOf(jwt) === before;
  const claims = getSessionClaims();
  if (claims && isSame(claims)) {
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
  if (isSame(heldToken())) {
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
