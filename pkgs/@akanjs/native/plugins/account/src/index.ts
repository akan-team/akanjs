import { definePlugin } from "../../../packages/core/src/index.ts";

export interface AccountMark {
  /** A mark of who is signed in, null when nobody is. */
  account: string | null;
  /** The person signed out. Without it a session that ended by itself, which leaves what waits for them. */
  signedOut?: boolean;
}

/**
 * Who is signed in, for the plugins that keep something for that person: the points of a track, pushes and places no
 * handler took, transfers. It is theirs alone, and goes once they sign out or somebody else signs in. akanjs calls it.
 */
export interface AccountApi {
  set(args: AccountMark): Promise<void>;
  /**
   * How much waits for the person, by the kind of its handler in the app's background.ts. The points of a track have one
   * more try first, which takes half a minute at most when the network is slow.
   */
  left(): Promise<{ left: Record<string, number> }>;
}

export const account = definePlugin<AccountApi>("account", { methods: ["set", "left"] });
