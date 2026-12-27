import type { PushNotificationSender } from "@libs/util/srvkit";
import type * as cnst from "../lib/cnst";

export type { PushNotificationSender };

export interface PushPayload {
  title: string;
  subtitle?: string;
  content?: string;
  /**
   * A dictionary key for the body, for a caller that ships no copy of its own — a shared library cannot hold a
   * Korean string, and translations belong in the owning module's dictionary. Resolved in the app's default
   * locale: a person carries no locale of their own yet.
   */
  contentKey?: string;
  level: cnst.NotiLevel["value"];
  url?: string;
  webUrl?: string; // the whole address for a browser, where `url` alone does not say which site
  // Collapse key — a second notification about the same conversation replaces the first instead of stacking.
  tag?: string;
  /**
   * A picture this server stores, a `File` or `PrivFile` or its id. A private one is shown at an address signed for it,
   * which ends with `expireAt`, or after a day: whoever holds the address sees the picture until then, so check first that
   * the sender may read a file whose id came with a request.
   */
  image?: string | { id: string };
  // A picture anybody may see, by address; `image` comes before it.
  imageUrl?: string;
  // Pushes of one group stand together in the tray. Where it is unset, an iPhone groups by `tag`.
  group?: string;
  // One of the app's `native.sounds`, by its file's name without `.wav`. An app without it plays the usual sound.
  sound?: string;
  badge?: number;
  // A device out of reach until then hears nothing of it.
  expireAt?: Date;
  // Group or channel name for communication notifications; unset in 1:1 talks.
  conversationTitle?: string;
  sender?: PushNotificationSender;
  // A name among the buttons the app registered; a device that does not draw them shows the push without.
  buttons?: string;
  // The app's own keys, for the page that hears of a press or a tap. A desktop app gets none of them.
  data?: Record<string, string>;
  // False for a caller whose own row already records the event (an activity row), so the person's log holds it once.
  isRecorded?: boolean;
}

export interface PushOutcome {
  targetUserIds: string[];
  tokenNum: number;
  successCount: number;
  prunedTokens: string[];
}
