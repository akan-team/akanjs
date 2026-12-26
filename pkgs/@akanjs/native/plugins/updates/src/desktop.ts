// Desktop app updates (UP-1): the whole app is replaced (macOS the .app, Windows and Linux the app
// folder); the same API as the web bundle updates of iOS / Android (UP-2), with the same trial /
// confirm / rollback rules.
//
// - The manifest is signed as a whole (Ed25519); nothing in it is used before the signature checks
//   out, and its `arch` must be this app's (an app for the other CPU would not even start, so it
//   could not roll back). Protocol v2 reads the envelope `<url>/<os>-<arch>/<channel>/app.json`
//   (e.g. macos-arm64) as a phone does, with its key ring, revocations and sequence rule, and its
//   `target` must be this app's; v1 read `<channel>.json` and its `.sig`, by the first key only.
// - The release is a tar of the app. An app that still has its own release's tar (kept after
//   every update) gets the small delta from that release (packages/desktop/src/delta.ts); otherwise the full
//   gzip archive. Either way the tar's sha256 must match the manifest.
// - It is unpacked next to the app (`<App>.app.update-<bundle>`, same volume, so the swap is a
//   rename: Electrobun extractor/main.zig:7355-7373), checked (app id; macOS `codesign --verify`;
//   the signer of an app a team or Authenticode signed), flushed to the disk, and swapped in by
//   apply(): <App>.app → <App>.app.previous, the new one → <App>.app, relaunch. macOS and Linux exchange
//   the two and rename the old one after it (packages/desktop/src/moves.ts), so a kill at any moment leaves
//   an app at the path; the next start finishes what the kill cut short (finishSwap). Windows does not
//   rename a folder whose program is running, so there a helper
//   (PowerShell, started through cmd.exe to outlive the app) waits for the app to exit, does the renames
//   and starts the result (moveThenRelaunch); a RunOnce value puts back what a shutdown left half moved.
// - The new app runs on trial. notifyReady() within updates.readyTimeout of its page's load confirms
//   it and removes .previous; a timeout, or a launch after three that did not confirm, swaps .previous back
//   and relaunches it. Nothing is applied while a release is on trial: that would replace .previous.
// - An app that carries a server confirms only once that server answered ready and stayed up for
//   SERVER_SETTLE, and while it is up; its clock starts then. A server that gives up, or is not up
//   SERVER_BOOT_ALLOWANCE after the start, rolls the release back at once but fails it only after
//   MAX_STRIKES tries, as a Windows swap that did not happen does: the cause may be this PC's moment
//   (a lock, a scan), so the release stays downloaded for the next apply.
//   Electrobun deletes .previous as soon as the new app launched (main.zig:7811-7818) and Tauri
//   drops its backup when the final rename fails (updater.rs:1429-1476); here the old app stays
//   until the new one said it works.
// - Unless updates.automatic is false, the app looks for a release by itself (AUTO_CHECK_DELAY after it
//   starts, then every AUTO_CHECK_INTERVAL), downloads it, and swaps it in as the app quits, without a
//   relaunch: the next launch runs it on trial, as a phone runs a downloaded bundle from its next cold start.
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { isChannelName } from "../../../packages/core/src/kernel.ts";
import { defineDesktopPlugin, type DesktopPlugin } from "../../../packages/desktop/src/plugin.ts";
import { checkRelease } from "./desktopCheck.ts";
import { download } from "./desktopDownload.ts";
import { apply } from "./desktopInstall.ts";
import { packagedUpdates, packageOf } from "./desktopPackaged.ts";
import {
  createUpdater,
  type DesktopUpdatesOptions,
  ifRunning,
  need,
  readState,
  runningIs,
  writeState,
} from "./desktopState.ts";
import { confirm, setup } from "./desktopTrial.ts";
import type { UpdatesApi, UpdatesEvents, UpdateState } from "./index.ts";

export { type DesktopUpdatesOptions, MAX_STRIKES, type UpdatesConfig } from "./desktopState.ts";

export function createDesktopUpdates(options: DesktopUpdatesOptions = {}): DesktopPlugin<UpdatesApi, UpdatesEvents> {
  const u = createUpdater(options);
  const packagedAs = u.config ? packageOf(u) : undefined;
  if (u.config && packagedAs) return packagedUpdates(u.config, packagedAs);
  const plugin: DesktopPlugin<UpdatesApi, UpdatesEvents> = {
    id: "updates",
    setup: (ctx) => setup(u, ctx),
    // download() emits progress itself (ctx.emit); the source only registers the page's listener.
    events: { progress: () => () => {} },
    methods: {
      async getState() {
        const c = need(u);
        const state = readState(u);
        const current = ifRunning(u, state.trial) ?? ifRunning(u, state.current);
        return {
          bundle: current?.bundle ?? null,
          sequence: current?.sequence ?? c.embeddedSequence,
          pending: state.pending?.bundle ?? null,
          trial: u.onTrial || u.rollingBack,
          rolledBack: state.rolledBack ?? null,
          channel: c.channel,
          nativeApi: c.nativeApi,
        } satisfies UpdateState;
      },

      check: () => checkRelease(u),

      download: (_args, ctx) => download(u, ctx),

      apply: (_args, ctx) => apply(u, ctx),

      notifyReady: (_args, ctx) => confirm(u, ctx),

      async setChannel(args) {
        need(u);
        const channel = (args as { channel?: unknown } | undefined)?.channel ?? null;
        if (channel !== null && (typeof channel !== "string" || !isChannelName(channel)))
          throw new AkanNativeError(
            "INVALID_ARGS",
            "channel must be a channel name (lowercase letters, digits, . _ -; up to 41) or null",
          );
        const state = readState(u);
        const left = need(u, state).channel;
        if (channel === null) delete state.channel;
        else state.channel = channel;
        //? A download is its channel's release: the device that left the channel must not install it.
        if (state.pending && need(u, state).channel !== left) {
          rmSync(dirname(state.pending.staged), { recursive: true, force: true });
          state.pending = undefined;
        }
        writeState(u, state);
      },

      async reset() {
        need(u);
        const state = readState(u);
        if (state.pending) rmSync(dirname(state.pending.staged), { recursive: true, force: true });
        //? A release on trial keeps its record, and a rollback that did not happen its retry: without them the running
        //? app could be neither confirmed nor put back.
        writeState(u, {
          failed: [],
          ...(state.current ? { current: state.current } : {}),
          ...(runningIs(u, state.trial) ? { trial: state.trial } : {}),
          ...(state.rollback ? { rollback: state.rollback } : {}),
          ...(state.installed !== undefined ? { installed: state.installed } : {}),
          ...(state.channel ? { channel: state.channel } : {}),
          ...(state.revokedKeys ? { revokedKeys: state.revokedKeys } : {}),
        });
      },
    },
  };
  return plugin;
}

export default defineDesktopPlugin<UpdatesApi, UpdatesEvents>(createDesktopUpdates());
