import type { Guard, GuardScope, SignalContext } from "akanjs/signal";

import { accountOf, isAdmin } from "./callerAccount";
import { OwnPasskey } from "./ownPasskey";

// The caller holds the passkey, or is an admin helping a member whose device is lost.
export class OwnPasskeyOrAdmin implements Guard {
  //? Fetch serializes guards by this name, and a minified class name would break the API explorer's filter.
  static name = "OwnPasskeyOrAdmin";
  static scope: GuardScope = "resource";
  async canPass(context: SignalContext): Promise<boolean> {
    return isAdmin(accountOf(context)) || (await OwnPasskey.isHeldBy(context));
  }
}
