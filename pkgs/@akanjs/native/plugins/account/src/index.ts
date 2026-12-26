import { definePlugin } from "../../../packages/core/src/index.ts";
import { web } from "./web.ts";

export interface AccountMark {
  /** A mark of who is signed in, null when nobody is. */
  account: string | null;
  /** The person signed out. Without it a session that ended by itself, which leaves what waits for them. */
  signedOut?: boolean;
}

/**
 * Who is signed in, for the plugins that keep something for that person. The points of a track, pushes and places no
 * handler took and transfers go once they sign out or somebody else signs in; what other apps sent waits in the inbox of
 * `incoming` until they are back. akanjs calls it.
 */
export interface AccountApi {
  set(args: AccountMark): Promise<void>;
  /**
   * How much waits for the person, by the kind of its handler in the app's background.ts. The points of a track have one
   * more try first, which can take half a minute on a slow network.
   */
  left(): Promise<{ left: Record<string, number> }>;
}

export const account = definePlugin<AccountApi>("account", { methods: ["set", "left"], web });
