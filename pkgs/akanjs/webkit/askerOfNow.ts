import { ServerOrigin } from "../base/serverOrigin";
import { sessionIdentity } from "../client/sessionIdentity";

/** Who is signed in now, and on which server. */
export const askerOfNow = () => `${sessionIdentity()} ${ServerOrigin.active ?? ""}`;
