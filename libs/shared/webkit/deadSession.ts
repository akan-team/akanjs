import { withRedirectQuery } from "@libs/shared/common";
import { getEnv } from "akanjs/base";
import { resetAuth, router } from "akanjs/client";
import { getLiveSelf } from "./cookie";
import { sessionTokenOf } from "./refreshToken";
import { SignOutPress } from "./signOutPress";

export class DeadSession {
  static readonly #refusal = "shared.error.noAuthenticationAccount";

  //? akanjs's live-self check reads only the token's exp, so a session the server ended still passes the guards.
  static isOf(error: unknown) {
    return error instanceof Error && error.message === DeadSession.#refusal;
  }

  static async answerOf<Answer extends string>(ask: Promise<Answer>, otherwise: Answer): Promise<Answer | "dead"> {
    return await ask.catch((error: unknown) => (DeadSession.isOf(error) ? "dead" : otherwise));
  }

  static leave(path?: string, signinPath = "/signin"): never {
    const isServer = getEnv().side === "server";
    if (!isServer) resetAuth({ sessionEnded: true });
    //? A page render cannot expire the HttpOnly session cookie, so /signin would take it for a live one and send the person back.
    const redirect = SignOutPress.returnTo(path);
    const query = { ...(isServer ? { reauth: "1" } : {}), ...(redirect ? { redirect } : {}) };
    return router.redirect(withRedirectQuery(signinPath, query));
  }

  //? An app may come back to a server it left while its session there ended: a sign-in page that trusted the kept
  //? token would send the person on to a page that sends them back.
  static async forgetIfEnded(ask: () => Promise<unknown>) {
    if (getEnv().renderMode !== "csr" || !getLiveSelf()) return;
    const held = sessionTokenOf();
    const isEnded = await ask().then(
      () => false,
      (error: unknown) => DeadSession.isOf(error),
    );
    if (isEnded && sessionTokenOf() === held) resetAuth({ sessionEnded: true });
  }

  static async leaveIfEnded(ask: () => Promise<unknown>, path?: string, signinPath?: string) {
    if (!getLiveSelf()) return;
    const answered = ask().then(
      () => undefined,
      (error: unknown) => {
        if (DeadSession.isOf(error)) DeadSession.leave(path, signinPath);
      },
    );
    //? In the app a guard holds the screen while it waits, so there the person is moved once the answer has come.
    if (getEnv().side === "server") await answered;
  }
}
