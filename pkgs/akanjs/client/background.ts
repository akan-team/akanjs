import type { PushMessage } from "@akanjs/native/plugins/push";
import type { TransferEnd } from "@akanjs/native/plugins/transfers";
import { shellBoot } from "../base/shellBoot";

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

/** The plugin that tells of each kind, which the app's `akan.config.ts` brings. */
const sources: Record<BackgroundKind, string> = { push: "push", transfer: "transfers" };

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

  /** Debug builds only: hands the background page an event as the system would, and says what came of it and when. */
  run: async <Kind extends BackgroundKind>(kind: Kind, event: BackgroundEvent<Kind>) => {
    const { background: plugin } = await import("@akanjs/native/plugins/background");
    return await plugin.run({ kind, data: { ...event } });
  },
});
