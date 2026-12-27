import { background as shell, type BackgroundOutcome, type BackgroundTask } from "@akanjs/native/plugins/background";
import { keptDeviceEvent } from "@akanjs/native/plugins/bluetooth-background";
import { isOwnAuthToken } from "akanjs/common";
import type { BackgroundHandlers, BackgroundRun } from "../client/background";
import { signInClientRuntime } from "../client/clientRuntime";
import { getStoredAuthToken } from "../client/cookie";

type ToldData = BackgroundTask["data"];

const abortAheadMs = 5000;

const isToldDevice = (kind: string, data: ToldData): data is ToldData & Parameters<typeof keptDeviceEvent>[0] =>
  kind === "device" && Array.isArray(data.values);

const handlerOf = (
  { schedule, ...handlers }: BackgroundHandlers,
  { kind, name = "", data }: BackgroundTask,
): ((run: BackgroundRun) => unknown) | undefined => {
  if (kind === "schedule") return schedule?.[name]?.run;
  const handler = (handlers as Record<string, ((event: unknown, run: BackgroundRun) => unknown) | undefined>)[kind];
  //? Bytes cross the bridge as text, and a handler gets what a page gets.
  const event = isToldDevice(kind, data) ? keptDeviceEvent(data) : data;
  return handler && ((run) => handler(event, run));
};

const run = async (handlers: BackgroundHandlers, task: BackgroundTask): Promise<BackgroundOutcome> => {
  const handler = handlerOf(handlers, task);
  if (!handler) return "failed";
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), Math.max(0, task.limit - abortAheadMs));
  try {
    return (await handler({ signal: abort.signal })) === false ? "none" : "new";
  } catch (error) {
    //? As an error nobody caught: the shell reports those, and a page nobody sees has no other way to say it.
    reportError(error);
    return "failed";
  } finally {
    clearTimeout(timer);
  }
};

/** Signs the page in as who is signed in now, unless it is `signedIn` with that token, and returns the token. */
const signIn = async (signedIn?: string): Promise<string | undefined> => {
  //? A phone that was not unlocked since it started keeps its key chain shut; a handler may well do without a sign-in.
  const jwt = await getStoredAuthToken().catch((error: unknown) => reportError(error));
  if (!jwt || jwt === signedIn || !isOwnAuthToken(jwt)) return signedIn;
  //? Not `initAuth`, which stores the token again: that would undo a sign-out in the app meanwhile. Handlers that use
  //? plugins alone bring no client to sign in.
  signInClientRuntime(jwt);
  return jwt;
};

/** Runs an app's `background.ts` in the page without a window: one event after the other, until the shell has none. */
export const bootBackground = async (handlers: BackgroundHandlers) => {
  let signedIn: string | undefined;
  for (let { task } = await shell.task(); task; { task } = await shell.task()) {
    //? Before each: somebody may have signed in on the screen while the one before was handled.
    signedIn = await signIn(signedIn);
    await shell.done({ id: task.id, outcome: await run(handlers, task) });
  }
};
