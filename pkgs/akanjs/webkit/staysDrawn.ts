import { isUnreachable } from "akanjs/common";
import { sessionIdentity } from "../client/sessionIdentity";
import { CsrGoneScript } from "./CsrGoneScript";
import { CsrServer } from "./CsrServer";

//? A crash or a 5xx says nothing of what the page shows. A refusal the app worded says it is gone, closed or not theirs.
const isBreakdown = (error: unknown) => {
  const { digest, statusCode } = Object(error) as { digest?: unknown; statusCode?: unknown };
  return typeof digest !== "string" && !(typeof statusCode === "number" && statusCode < 500);
};

/** Who is signed in now, and on which server. */
export const askerOfNow = () => `${sessionIdentity()} ${CsrServer.active ?? ""}`;

/** Whether what a layer drew for `asker` stays on screen as the render that was to renew it ends in `error`. */
export const staysDrawn = (error: unknown, asker: string | undefined): boolean =>
  isUnreachable(error) || (isBreakdown(error) && asker === askerOfNow() && !CsrGoneScript.mayBe(error));
