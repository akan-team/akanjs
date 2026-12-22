import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AkanNativeError, isAkanNativeError } from "../../../packages/core/src/index.ts";
import { moveFolders } from "../../../packages/desktop/src/moves.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import type { RelaunchOptions } from "../../../packages/desktop/src/relaunch.ts";
import { checkRelease } from "./desktopCheck.ts";
import { checkWithin, download, dropChanged, recheck, stagedRefusal } from "./desktopDownload.ts";
import {
  alive,
  applicable,
  bootTime,
  carries,
  entryOf,
  fail,
  need,
  notRollingBack,
  readState,
  runningIs,
  serverRefusal,
  type State,
  type Updater,
  type UpdatesConfig,
  writeState,
} from "./desktopState.ts";

/** A quit request waits at most this for the download's check: codesign of a large bundle takes seconds. */
const QUIT_CHECK_TIMEOUT = 10_000;
/** The install at quit waits at most this for a check still running: all quit hooks share QUIT_HOOK_TIMEOUT. */
const QUIT_CHECK_WAIT = 500;

export const recover = (u: Updater): RelaunchOptions["recover"] =>
  u.windows && u.config
    ? { script: join(u.dir, "recover.ps1"), name: `akan-native-update ${u.config.app}` }
    : undefined;
export const moveThenRelaunch = (u: Updater, moves: [string, string][], app: string, start = true) =>
  u.relaunch(u.executableIn(app), moves, recover(u), start);

/**
 * Moves the download into place, on trial, and starts it once this process has exited, or (`start` false) leaves it
 * for the next launch.
 */
export const install = async (
  u: Updater,
  c: UpdatesConfig,
  state: State,
  pending: NonNullable<State["pending"]>,
  start: boolean,
) => {
  const app = u.installed as string;
  const previous = `${app}.previous`;
  rmSync(previous, { recursive: true, force: true });
  const entry = entryOf(pending);
  if (u.windows) {
    // The helper swaps once this app has exited; the staging folder (now empty) goes at the next start.
    state.trial = { ...entry, previous, attempts: 0, from: c.embeddedSequence, staged: pending.staged };
    state.pending = undefined;
    writeState(u, state);
    try {
      await moveThenRelaunch(
        u,
        [
          [app, previous],
          [pending.staged, app],
        ],
        app,
        start,
      );
    } catch (error) {
      state.trial = undefined;
      state.pending = pending;
      writeState(u, state);
      throw new AkanNativeError("INTERNAL", `could not hand the update to the helper that moves it: ${error}`);
    }
    return;
  }
  // The trial is on record before the swap: a crash in between leaves a trial whose app
  // does not run (setup drops it), never a new app without a trial to roll back. `staged` is where
  // a kill right after the exchange leaves the replaced app, which setup then moves to .previous.
  state.trial = { ...entry, previous, attempts: 0, staged: pending.staged };
  state.pending = undefined;
  writeState(u, state);
  try {
    moveFolders([
      [app, previous],
      [pending.staged, app],
    ]);
  } catch (error) {
    state.trial = undefined;
    state.pending = pending;
    writeState(u, state);
    throw new AkanNativeError("INTERNAL", `could not move the update into place: ${error}`);
  }
  if (!existsSync(pending.staged)) rmSync(dirname(pending.staged), { recursive: true, force: true });
  if (start) await moveThenRelaunch(u, [], app);
};

//? Windows and Linux start another copy of an app without single-instance: only one copy updates by itself, or
//? its download could unpack into the folder the other's quit moves into place.
export const ownerPath = (u: Updater) => join(u.dir, "automatic.json");
export const ownsAutomatic = (u: Updater): boolean => {
  const boot = bootTime();
  try {
    const { pid, boot: since } = JSON.parse(readFileSync(ownerPath(u), "utf8")) as { pid?: unknown; boot?: unknown };
    if (pid === process.pid) return true;
    if (typeof pid === "number" && typeof since === "number" && Math.abs(since - boot) <= 60 && alive(pid))
      return false;
  } catch {} // none yet, or one a power cut cut short
  try {
    mkdirSync(u.dir, { recursive: true });
    writeFileSync(ownerPath(u), JSON.stringify({ pid: process.pid, boot }));
    return true;
  } catch {
    return false;
  }
};
export const checkInBackground = async (u: Updater, ctx: DesktopContext) => {
  try {
    if ((await checkRelease(u)).available) await download(u, ctx);
  } catch (error) {
    //? NOT_FOUND: nothing published to the channel yet. An offline PC fails at every check: the first one is told.
    if (isAkanNativeError(error, "NOT_FOUND") || u.autoFailureTold) return;
    u.autoFailureTold = true;
    console.warn("[akan-native] updates: the background check failed", error);
  }
};
export const scheduleChecks = (u: Updater, ctx: DesktopContext, delay: number) => {
  u.autoTimer = setTimeout(async () => {
    if (u.quitting || u.rollingBack) return;
    //? A release on trial is not competed with: its first run decides whether it stays.
    if (u.onTrial) return scheduleChecks(u, ctx, u.autoCheckDelay);
    if (ownsAutomatic(u)) await checkInBackground(u, ctx);
    if (!u.quitting) scheduleChecks(u, ctx, u.autoCheckInterval);
  }, delay);
};
//? A quit while a release is on trial or being rolled back installs nothing: .previous is what that trial goes back
//? to. The owner record goes, since Windows soon gives its PID to another process.
export const installAtQuit = async (u: Updater) => {
  u.quitting = true;
  clearTimeout(u.autoTimer);
  if (!u.installed || !ownsAutomatic(u)) return;
  try {
    const state = readState(u);
    const pending = state.pending;
    if (u.rollingBack || runningIs(u, state.trial) || !pending || !existsSync(pending.staged)) return;
    const c = need(u, state);
    if (!applicable(u, c, state, pending) || serverRefusal(u, carries(u, pending.staged), u.installed)) return;
    const check = u.checked;
    if (check?.staged !== pending.staged) return;
    const changed = await checkWithin(check.refusal, QUIT_CHECK_WAIT);
    if (changed === undefined) {
      console.warn("[akan-native] updates: the download's check did not finish; it stays for the next quit");
      return;
    }
    if (changed) {
      console.warn(`[akan-native] updates: ${dropChanged(u, pending, changed)}`);
      return;
    }
    const latest = readState(u);
    if (latest.pending?.staged !== pending.staged || runningIs(u, latest.trial)) return;
    await install(u, c, latest, pending, false);
  } catch (error) {
    console.warn("[akan-native] updates: the download stays for the next quit", error);
  } finally {
    rmSync(ownerPath(u), { force: true });
  }
};

export const checkBeforeQuit = async (u: Updater) => {
  const state = readState(u);
  const pending = state.pending;
  if (!u.installed || u.rollingBack || runningIs(u, state.trial) || !pending || !existsSync(pending.staged)) return;
  if (!ownsAutomatic(u)) return;
  await checkWithin(recheck(u, pending.staged), QUIT_CHECK_TIMEOUT).catch(() => {});
};

export const apply = async (u: Updater, ctx: DesktopContext): Promise<void> => {
  const c = need(u);
  const app = u.installed as string;
  notRollingBack(u);
  const state = readState(u);
  //? .previous is what a release on trial rolls back to: applying another would replace it with that release.
  if (runningIs(u, state.trial))
    throw new AkanNativeError("NOT_ALLOWED", "the running release is on trial: apply once notifyReady() confirmed it");
  const pending = state.pending;
  if (!pending || !existsSync(pending.staged) || !applicable(u, c, state, pending))
    throw new AkanNativeError("NOT_FOUND", "no downloaded update to apply");
  const refusal = serverRefusal(u, carries(u, pending.staged), app);
  if (refusal) {
    rmSync(dirname(pending.staged), { recursive: true, force: true });
    state.pending = undefined;
    fail(state, pending.bundle, refusal);
    writeState(u, state);
    u.reports.record("failed", pending, "server");
    throw new AkanNativeError("NOT_ALLOWED", refusal);
  }
  const changed = await stagedRefusal(u, pending.staged, app);
  if (changed) throw new AkanNativeError("NOT_ALLOWED", dropChanged(u, pending, changed));
  const latest = readState(u);
  if (latest.pending?.staged !== pending.staged || runningIs(u, latest.trial))
    throw new AkanNativeError("CANCELLED", "the download changed while it was checked; apply again");
  await install(u, c, latest, pending, true);
  setTimeout(() => ctx.quit(0), 50); // answer first
};
