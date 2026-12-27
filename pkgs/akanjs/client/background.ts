import type { KeptDeviceEvent } from "@akanjs/native/plugins/bluetooth-background";
import type { PlaceEvent } from "@akanjs/native/plugins/places";
import type { PushMessage } from "@akanjs/native/plugins/push";
import type { TrackPoint } from "@akanjs/native/plugins/track";
import type { TransferEnd } from "@akanjs/native/plugins/transfers";
import { shellBoot } from "../base/shellBoot";

export interface BackgroundRun {
  /** Aborts five seconds before the system takes the page away. */
  signal: AbortSignal;
}

export interface BackgroundSchedule {
  /** `"15m"` at least, `"6h"`, `"1d"`: the system picks the moment, a phone often a later one. */
  every: `${number}${"m" | "h" | "d"}`;
  /** A phone runs it on a charger only, and gives it five minutes, as a desktop does without asking for one. */
  charging?: boolean;
  run: (run: BackgroundRun) => BackgroundResult;
}

/** `false`: there was nothing to do, which iOS counts when it decides how often to wake the app. */
export type BackgroundResult = undefined | boolean | Promise<undefined | boolean | void>;

/**
 * What an app does while nobody looks at it, the default export of its `background.ts`. Each runs in a page without a
 * window: `fetch` and the plugins that need no window work there, the store and components do not exist.
 */
export interface BackgroundHandlers {
  /** A push that came with no page in front to hear it as `received`. iOS and Android. */
  push?: (message: Omit<PushMessage, "late">, run: BackgroundRun) => BackgroundResult;
  /** A transfer that ended with no page in front to hear its `end`. */
  transfer?: (end: TransferEnd, run: BackgroundRun) => BackgroundResult;
  /** The phone came to one of the `places` or left it, with no page in front to hear it. */
  place?: (event: Omit<PlaceEvent, "late">, run: BackgroundRun) => BackgroundResult;
  /** New points of a `track`, about once a minute while it moves and once at its end. What fails comes again with the next. */
  positions?: (event: { points: TrackPoint[] }, run: BackgroundRun) => BackgroundResult;
  /**
   * A device of `keepDevice` came or left, or sent values: all of the last minute at most, or of a few seconds after a
   * pause. What fails comes again.
   */
  device?: (event: KeptDeviceEvent, run: BackgroundRun) => BackgroundResult;
  /** By a name of your own. A phone's system starts the app for them, a desktop runs them while the app does. */
  schedule?: Record<string, BackgroundSchedule>;
}

export type BackgroundKind = keyof BackgroundHandlers;

/** What a handler is given; of a `schedule` one, its name. */
export type BackgroundEvent<Kind extends BackgroundKind> =
  NonNullable<BackgroundHandlers[Kind]> extends (event: infer Event, run: BackgroundRun) => unknown ? Event : string;

/** The plugin that tells of each kind, which the app's `akan.config.ts` brings. */
const sources: Record<BackgroundKind, string> = {
  push: "push",
  transfer: "transfers",
  positions: "track",
  place: "places",
  device: "bluetooth-background",
  schedule: "schedule",
};

/** Bytes cross the bridge as text. */
const toldDevice = async (event: KeptDeviceEvent) =>
  (await import("@akanjs/native/plugins/bluetooth-background")).toldDeviceEvent(event);

/** The default export of `apps/<app>/background.ts`, which the build finds the handlers' names in as they are written. */
const define = <Handlers extends BackgroundHandlers>(handlers: Handlers): Handlers => handlers;

export const background = /* @__PURE__ */ Object.assign(define, {
  /** Whether this app can be woken for `kind` on this device. A browser never is. */
  isSupported: (kind: BackgroundKind) => {
    const { background: page, [sources[kind]]: source } = shellBoot()?.plugins ?? {};
    return !!page && !!source;
  },

  /**
   * What waits on this device for the person signed in and goes when they sign out, by the kind of its handler: ask before
   * a sign-out. Empty in a browser.
   */
  left: async (): Promise<Partial<Record<BackgroundKind, number>>> => {
    if (!shellBoot()?.plugins?.account) return {};
    const { account } = await import("@akanjs/native/plugins/account");
    return (await account.left()).left;
  },

  /** Debug builds only: hands the background page an event as the system would, and says what came of it and when. Of a `schedule` handler, its name. */
  run: async <Kind extends BackgroundKind>(kind: Kind, event: BackgroundEvent<Kind>) => {
    const { background: plugin } = await import("@akanjs/native/plugins/background");
    if (typeof event === "string") return await plugin.run({ kind, name: event });
    const data = kind === "device" ? await toldDevice(event as KeptDeviceEvent) : event;
    return await plugin.run({ kind, data: Object.assign({}, data) });
  },
});
