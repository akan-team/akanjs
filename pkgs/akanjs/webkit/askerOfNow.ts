import { ServerOrigin } from "../base/serverOrigin";
import { sessionAccount, sessionIdentity } from "../client/sessionIdentity";

const onServerOfNow = (who: string) => `${who} ${ServerOrigin.active ?? ""}`;

/** Who is signed in now, and on which server. */
export const askerOfNow = () => onServerOfNow(sessionIdentity());

/** The same, and one mark for all a person's nicknames and roles. */
export const accountOfNow = () => onServerOfNow(sessionAccount());
