import type { Guard, GuardScope, SignalContext } from "akanjs/signal";

import type * as srv from "../lib/srv";
import { accountOf, activeUserId } from "./callerAccount";

// `passkeyId` is a passkey of the caller, on the caller's own sign-in. Without it, one member renames or removes
// another's way in, or an administrator does so as the member.
export class OwnPasskey implements Guard {
  //? Fetch serializes guards by this name, and a minified class name would break the API explorer's filter.
  static name = "OwnPasskey";
  static scope: GuardScope = "resource";
  async canPass(context: SignalContext): Promise<boolean> {
    return (await OwnPasskey.isHeldBy(context)) && (await OwnPasskey.#isOwnSignin(context));
  }
  static async isHeldBy(context: SignalContext): Promise<boolean> {
    const userId = activeUserId(accountOf(context));
    const passkeyId = context.getArg<string>("passkeyId");
    if (!userId || !passkeyId) return false;
    return await context.getService<srv.PasskeyService>("passkey").isHeldBy(passkeyId, userId);
  }
  static async #isOwnSignin(context: SignalContext) {
    const account = accountOf(context);
    const userId = activeUserId(account);
    return (
      !!userId && !!account && (await context.getService<srv.PasskeyService>("passkey").isOwnSignin(userId, account))
    );
  }
}
