import type { PushMessage } from "@akanjs/native/plugins/push";
import type { TransferEnd } from "@akanjs/native/plugins/transfers";
import { shellBoot } from "../base/shellBoot";
import { nativePlatform, shellPlatform } from "./nativeShell";

export interface BackgroundRun {
  /** Aborts five seconds before the system takes the page away. */
  signal: AbortSignal;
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
}

export type BackgroundKind = keyof BackgroundHandlers;

export type BackgroundEvent<Kind extends BackgroundKind> = Parameters<NonNullable<BackgroundHandlers[Kind]>>[0];

const kinds: Record<BackgroundKind, () => boolean> = {
  push: () => nativePlatform() !== null,
  transfer: () => shellPlatform() !== null,
};

/** The default export of `apps/<app>/background.ts`, which the build finds the handlers' names in as they are written. */
const define = <Handlers extends BackgroundHandlers>(handlers: Handlers): Handlers => handlers;

export const background = Object.assign(define, {
  /** Whether this app, on this device, is woken for `kind`. A browser never is. */
  isSupported: (kind: BackgroundKind) => !!shellBoot()?.plugins?.background && kinds[kind](),

  /** Debug builds only: hands the background page an event as the system would, and says what came of it and when. */
  run: async <Kind extends BackgroundKind>(kind: Kind, event: BackgroundEvent<Kind>) => {
    const { background: plugin } = await import("@akanjs/native/plugins/background");
    return await plugin.run({ kind, data: { ...event } });
  },
});
