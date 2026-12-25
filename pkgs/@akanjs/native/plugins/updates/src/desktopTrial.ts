import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { MAX_TRIAL_STARTS, trialVerdict } from "../../../packages/core/src/kernel.ts";
import type { DesktopContext, DesktopServerState, DesktopServerStatus } from "../../../packages/desktop/src/plugin.ts";
import { recheck } from "./desktopDownload.ts";
import { checkBeforeQuit, installAtQuit, moveThenRelaunch, scheduleChecks } from "./desktopInstall.ts";
import {
  alive,
  applicable,
  bootTime,
  entryOf,
  MAX_STRIKES,
  need,
  readConfig,
  readState,
  runningIs,
  type State,
  strike,
  type Undone,
  type Updater,
  type UpdatesConfig,
  writeState,
} from "./desktopState.ts";

/**
 * Windows: the version Settings > Apps shows for an app the installer put here (windows-installer.ts writes the key
 * and puts the uninstaller beside the folder). A copy of the app elsewhere leaves the installed one's entry alone.
 * Best effort: the update stands anyway.
 */
async function recordInstalledVersion(appId: string, app: string | null, version: string): Promise<void> {
  if (!app || !version || !existsSync(`${app}.uninstall.exe`)) return;
  const key = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${appId}`;
  //? Only exit codes are read: reg.exe writes in the OEM code page, which a non-ASCII profile folder would garble.
  const reg = async (args: string[]) =>
    (await Bun.spawn(["reg.exe", ...args], { stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true })
      .exited) === 0;
  try {
    if (await reg(["query", key, "/v", "InstallLocation"]))
      await reg(["add", key, "/v", "DisplayVersion", "/t", "REG_SZ", "/d", version, "/f"]);
  } catch (error) {
    console.warn("[akan-native] updates: cannot record the installed version", error);
  }
}

/**
 * Puts .previous back, then relaunches it. A release whose server did not come up may pass another time: it stays
 * downloaded as the pending update until it had MAX_STRIKES; any other is failed.
 */
export const rollBack = async (
  u: Updater,
  server: DesktopServerStatus | null,
  state: State,
  quit: (code: number) => void,
  why: string,
  reason: Undone,
): Promise<void> => {
  const trial = state.trial;
  if (!trial || !u.installed) return; // settled meanwhile (another instance, notifyReady)
  const app = u.installed;
  u.reports.record("rolledBack", trial, reason);
  const failed = strike(state, trial.bundle, why, reason === "server" ? MAX_STRIKES : 1);
  const tries = failed ? "" : `, to be tried again (${state.strikes?.[trial.bundle]} of ${MAX_STRIKES})`;
  console.warn(`[akan-native] updates: ${trial.bundle} ${why}; rolling back${tries}`);
  state.trial = undefined;
  state.rolledBack = trial.bundle;
  if (!existsSync(trial.previous)) {
    writeState(u, state);
    return;
  }
  u.rollingBack = true;
  //? A newer download already waiting supersedes the release being tried again.
  const keep = !failed && !(state.pending && state.pending.sequence > trial.sequence);
  const to = keep ? join(`${app}.update-${trial.bundle}`, basename(app)) : `${app}.failed-${trial.bundle}`;
  rmSync(keep ? dirname(to) : to, { recursive: true, force: true });
  if (keep) {
    mkdirSync(dirname(to), { recursive: true });
    state.pending = { ...entryOf(trial), staged: to };
  }
  state.rollback = { build: trial.build, previous: trial.previous, to, attempts: 1, session: trial.session };
  writeState(u, state);
  try {
    //? Before the older app is in place: cut short anywhere, this release starts again and goes on from here.
    await takeDataBack(server, trial.session);
    // macOS, Linux: the running app can be renamed; its open files stay valid.
    await moveThenRelaunch(
      u,
      [
        [app, to],
        [trial.previous, app],
      ],
      app,
    );
  } catch (error) {
    console.error(`[akan-native] updates: ${trial.bundle} could not be rolled back; the next start tries again`, error);
    if (server?.state !== "stopped") return;
    //? The app is left without the server that ended for it: started again, it tries the rollback once more.
    await moveThenRelaunch(u, [], app).catch((cause: unknown) =>
      console.error("[akan-native] updates: cannot relaunch the app", cause),
    );
  }
  quit(0);
};

const takeDataBack = async (server: DesktopServerStatus | null, session: string | undefined) => {
  if (await server?.takeBack(session))
    console.warn("[akan-native] updates: the database is back as it was before this release migrated it");
};

/** null once the carried server answered ready and stayed up SERVER_SETTLE; else why it did not in time. */
export const serverVerdict = (u: Updater, server: DesktopServerStatus): Promise<string | null> =>
  new Promise((resolve) => {
    let settling: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe = () => {};
    const done = (why: string | null) => {
      clearTimeout(boot);
      clearTimeout(settling);
      unsubscribe();
      resolve(why);
    };
    const boot = setTimeout(() => done(`its server was not up within ${u.allowance / 1000} s`), u.allowance);
    const watch = (state: DesktopServerState) => {
      clearTimeout(settling);
      if (state === "up") settling = setTimeout(() => done(null), u.settleTime);
      else if (state === "gaveUp") done("its server gave up");
    };
    unsubscribe = server.onState(watch);
    watch(server.state);
  });
/** true once the server is up (now or at its next ready), false when it gave up or the app quits first. */
export const upAgain = (server: DesktopServerStatus) =>
  new Promise<boolean>((resolve) => {
    if (server.state === "up") return resolve(true);
    const unsubscribe = server.onState((state) => {
      if (state !== "up" && state !== "gaveUp" && state !== "stopped") return;
      unsubscribe();
      resolve(state === "up");
    });
  });

export const watchTrial = (u: Updater, ctx: DesktopContext, c: UpdatesConfig) => {
  u.onTrial = true;
  const failTrial = (why: string, reason: Undone) => {
    if (!u.onTrial) return;
    u.onTrial = false;
    clearTimeout(u.timer);
    void rollBack(u, ctx.server, readState(u), (code) => ctx.quit(code), why, reason);
  };
  const server = ctx.server;
  u.serverAnswered = server ? serverVerdict(u, server) : Promise.resolve(null);
  void u.serverAnswered.then((why) => why !== null && failTrial(why, "server"));
  server?.onState((state) => state === "gaveUp" && failTrial("its server gave up", "server"));
  ctx.onNativeEvent("pageLoad", (e) => {
    if (e.event !== "finished" || (e.window ?? 1) !== 1 || !u.onTrial) return;
    //? A carried server still starting (a new release's first run, its files being scanned) is not the release
    //? failing: the clock starts once the server has settled.
    void u.serverAnswered.then((why) => {
      if (why !== null || !u.onTrial) return;
      clearTimeout(u.timer);
      u.timer = setTimeout(() => failTrial("did not call notifyReady() in time", "timeout"), c.readyTimeout);
    });
  });
};

export const confirm = async (u: Updater, ctx: DesktopContext): Promise<void> => {
  const c = need(u);
  if (!u.onTrial) return;
  //? A release whose server never comes up is as broken as one whose page never renders: it is not
  //? confirmed, and the trial rolls it back.
  if ((await u.serverAnswered) !== null || !u.onTrial) return;
  //? A server that crashed after it settled is restarting: the release is confirmed once it answers again.
  if (ctx.server && !(await upAgain(ctx.server))) return;
  if (!u.onTrial) return;
  clearTimeout(u.timer);
  u.onTrial = false;
  const state = readState(u);
  const trial = state.trial;
  if (!trial) return;
  const entry = entryOf(trial);
  state.current = entry;
  state.trial = undefined;
  state.rolledBack = undefined;
  if (state.strikes) delete state.strikes[entry.bundle];
  writeState(u, state);
  u.reports.record("confirmed", entry);
  try {
    rmSync(trial.previous, { recursive: true, force: true });
  } catch (error) {
    console.warn(`[akan-native] updates: ${trial.previous} stays until the next start`, error);
  }
  if (u.windows) void recordInstalledVersion(c.app, u.installed, entry.version);
};

/**
 * macOS and Linux: a process killed between the exchange of two app folders and the rename after it left the replaced
 * app where the one now running came from. An app rolled back to knows it by the build of what lies in `previous`:
 * an app installed by hand over a rollback that never moved anything still has the good app there.
 */
const finishSwap = (u: Updater, { trial, rollback }: State) => {
  try {
    let left: [string, string] | undefined;
    if (trial?.staged && runningIs(u, trial)) left = [trial.staged, trial.previous];
    else if (
      rollback &&
      rollback.build !== u.config?.embeddedSequence &&
      readConfig(rollback.previous, u.mac)?.embeddedSequence === rollback.build
    )
      left = [rollback.previous, rollback.to];
    if (!left || !existsSync(left[0]) || existsSync(left[1])) return;
    mkdirSync(dirname(left[1]), { recursive: true });
    renameSync(...left);
  } catch (error) {
    console.warn("[akan-native] updates: a swap cut short could not be finished; the next start tries again", error);
  }
};

export const setup = async (u: Updater, ctx: DesktopContext) => {
  //? Local, never Roaming: the unpacked releases are the whole app, and a trial belongs to this PC's install. A debug
  //? build has the release app's id: a record of its own keeps it from dropping that app's downloads as older.
  u.dir = join(ctx.appLocalDataDir, ctx.dev ? "akan-native-updates-debug" : "akan-native-updates");
  const app = u.installed;
  if (!u.config || !app) return;
  u.reports.start({ dir: u.dir, dev: ctx.dev, appVersion: ctx.app.version, config: () => need(u) });
  const automatic = u.config.automatic !== false && !ctx.dev;
  if (automatic) {
    ctx.onBeforeQuit(() => checkBeforeQuit(u));
    ctx.onQuit(() => installAtQuit(u));
    scheduleChecks(u, ctx, u.autoCheckDelay);
  }
  const state = readState(u);
  finishSwap(u, state);
  let changed = false;
  //? Still the failed build of a rollback whose moves did not happen: not a reinstall, and the download kept for
  //? another try is this release, which the retry below moves into that download's folder.
  const rollbackToRedo = state.rollback?.build === u.config.embeddedSequence;
  //? Installed again (the installer, a copy of another build): what the earlier install refused says nothing now.
  if (
    !rollbackToRedo &&
    !runningIs(u, state.current) &&
    !runningIs(u, state.trial) &&
    state.installed !== u.config.embeddedSequence
  ) {
    if (state.installed !== undefined) {
      state.failed = [];
      state.reasons = undefined;
      state.strikes = undefined;
    }
    state.installed = u.config.embeddedSequence;
    changed = true;
  }
  //? A download from before the app was reinstalled at a newer build would take it back; a revoked key may sign one.
  if (state.pending && !rollbackToRedo && !applicable(u, u.config, state, state.pending)) {
    console.warn(`[akan-native] updates: ${state.pending.bundle} is not one this app takes now; dropping it`);
    state.pending = undefined;
    changed = true;
  }
  const rollback = state.rollback;
  if (rollback) {
    state.rollback = undefined;
    changed = true;
    //? Still the failed build: the moves of its rollback did not happen (a rename refused, a helper that never ran).
    if (
      rollback.build === u.config.embeddedSequence &&
      existsSync(rollback.previous) &&
      rollback.attempts < MAX_STRIKES
    ) {
      state.rollback = { ...rollback, attempts: rollback.attempts + 1 };
      writeState(u, state);
      console.warn("[akan-native] updates: the last rollback did not happen; trying it again");
      try {
        rmSync(rollback.to, { recursive: true, force: true });
        mkdirSync(dirname(rollback.to), { recursive: true });
        await takeDataBack(ctx.server, rollback.session);
        await moveThenRelaunch(
          u,
          [
            [app, rollback.to],
            [rollback.previous, app],
          ],
          app,
        );
        ctx.launch.exit(0);
        return;
      } catch (error) {
        console.error("[akan-native] updates: the rollback failed again", error);
      }
    }
  }
  if (state.trial && !runningIs(u, state.trial)) {
    const trial = state.trial;
    state.trial = undefined;
    changed = true;
    //? Still the build that applied it: the helper put the app back (a file stayed locked through its retries), or
    //? never ran (a logoff right after apply, PowerShell refused). The release waits for the next apply.
    if (trial.from === u.config.embeddedSequence) {
      const failed = strike(state, trial.bundle, "could not be moved into place");
      if (failed) u.reports.record("failed", trial, "disk");
      const tries = failed
        ? ""
        : `; it is tried again at the next apply (${state.strikes?.[trial.bundle]} of ${MAX_STRIKES})`;
      console.warn(`[akan-native] updates: ${trial.bundle} could not be moved into place${tries}`);
      if (
        !failed &&
        trial.staged &&
        existsSync(u.executableIn(trial.staged)) &&
        !(state.pending && state.pending.sequence > trial.sequence)
      )
        state.pending = { ...entryOf(trial), staged: trial.staged };
    }
  }
  if (changed) writeState(u, state);
  // Leftovers of earlier swaps: failed apps, unpacked updates nothing points at, the .previous of a confirmed release.
  const replaced = state.trial?.staged && existsSync(state.trial.staged) ? dirname(state.trial.staged) : "";
  const confirmed = !state.trial && !state.rollback && runningIs(u, state.current);
  for (const name of readdirSync(dirname(app))) {
    const path = join(dirname(app), name);
    if (
      name.startsWith(`${basename(app)}.failed-`) ||
      (name.startsWith(`${basename(app)}.update-`) &&
        path !== dirname(state.pending?.staged ?? "") &&
        path !== replaced) ||
      (name === `${basename(app)}.previous` && confirmed)
    ) {
      rmSync(path, { recursive: true, force: true });
    }
  }
  if (automatic && state.pending && !state.trial && existsSync(state.pending.staged)) recheck(u, state.pending.staged);
  const trial = state.trial;
  if (!trial) return;
  const boot = bootTime();
  //? An app that carries a server always has single-instance (build-desktop refuses it without): a second instance
  //? ends at that gate before any setup runs, so a live PID other than this one is never the trial.
  if (
    !ctx.server &&
    trial.pid !== undefined &&
    trial.pid !== process.pid &&
    (trial.boot === undefined || Math.abs(trial.boot - boot) <= 60) &&
    alive(trial.pid)
  ) {
    // A second instance (a deep link on Windows or Linux starts one) while the trial runs:
    // not a restart of the trial. single-instance hands over and this process exits.
    return;
  }
  if (trialVerdict(trial.attempts, false) === "failed")
    return rollBack(u, ctx.server, state, (code) => ctx.launch.exit(code), "never confirmed itself", "relaunch");
  if (++trial.attempts > 1)
    console.warn(
      `[akan-native] updates: ${trial.bundle} was closed before it confirmed itself; on trial again (start ${trial.attempts} of ${MAX_TRIAL_STARTS})`,
    );
  trial.pid = process.pid;
  trial.boot = boot;
  //? One trial, however many starts: its server keeps the copy of the first, from before the release wrote anything.
  ctx.server?.resume(trial.session);
  trial.session = ctx.server?.session;
  writeState(u, state);
  u.reports.record("applied", trial);
  watchTrial(u, ctx, u.config);
};
