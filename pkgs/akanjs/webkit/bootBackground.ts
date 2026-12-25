import {
  type BackgroundOutcome,
  type BackgroundTask,
  background as shell,
} from "@akanjs/native/plugins/background";
import type { BackgroundHandlers, BackgroundRun } from "../client/background";
import { getStoredAuthToken, initAuth } from "../client/cookie";

const abortAheadMs = 5000;

const run = async (handlers: BackgroundHandlers, { kind, data, limit }: BackgroundTask): Promise<BackgroundOutcome> => {
  const handler = (handlers as Record<string, ((event: unknown, run: BackgroundRun) => unknown) | undefined>)[kind];
  if (!handler) return "failed";
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), Math.max(0, limit - abortAheadMs));
  try {
    return (await handler(data, { signal: abort.signal })) === false ? "none" : "new";
  } catch (error) {
    //? As an error nobody caught: the shell reports those, and a page nobody sees has no other way to say it.
    reportError(error);
    return "failed";
  } finally {
    clearTimeout(timer);
  }
};

/** Runs an app's `background.ts` in the page without a window: one event after the other, until the shell has none. */
export const bootBackground = async (handlers: BackgroundHandlers) => {
  const jwt = await getStoredAuthToken();
  initAuth(jwt ? { jwt } : {});
  for (let { task } = await shell.task(); task; { task } = await shell.task())
    await shell.done({ id: task.id, outcome: await run(handlers, task) });
};
