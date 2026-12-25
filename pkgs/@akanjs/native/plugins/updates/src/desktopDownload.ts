import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { applyDelta } from "../../../packages/desktop/src/delta.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { decide, dropWithdrawn, fetchBytes, fetchRelease, patchFor, releases, revokeKeys } from "./desktopCheck.ts";
import {
  appIdOf,
  carries,
  fail,
  flush,
  type Manifest,
  minimumOsOf,
  need,
  notRollingBack,
  readState,
  serverRefusal,
  sha256,
  type State,
  systemRefusal,
  type Updater,
  writeState,
} from "./desktopState.ts";
import type { ReportedRelease, ReportReason } from "./reports.ts";
import { codesignProblem, signerRefusal } from "./signer.ts";

//? Never whichever tar.exe comes first on PATH: a GNU tar there (Git for Windows) reads "C:" as a remote host.
const tarBinary = () =>
  process.platform === "win32"
    ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
    : (["/usr/bin/tar", "/bin/tar"].find((path) => existsSync(path)) ?? "tar");

/** An unpacked release reaches the disk before a rename points the app at it: a power cut must not leave empty files. */
function flushTree(root: string): void {
  //? Linux flushes everything in one call and waits for it; an fsync per file costs a journal commit each there.
  if (process.platform === "linux" && Bun.spawnSync(["sync"]).exitCode === 0) return;
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) flush(path);
    }
    flush(folder, true);
  };
  walk(root);
}

//? macOS naps an app nobody looks at, and on a busy Mac a napped download waits for idle cores: seconds of work
//? took minutes (native/desktop/src/activity.rs). Best effort: without the hold it is only slower.
export const stayAwake = async (u: Updater, ctx: DesktopContext, reason: string): Promise<() => void> => {
  if (!u.mac) return () => {};
  const id = await ctx.shell("activity.begin", { reason }).then(
    (held) => (held as { id: number }).id,
    () => null,
  );
  return () => {
    if (id !== null) void ctx.shell("activity.end", { id }).catch(() => {});
  };
};

//? A staged download sits in a folder this user can write until it installs, so it is checked again right before.
export const stagedRefusal = async (u: Updater, staged: string, app: string): Promise<string | null> =>
  (await codesignProblem(u.signing, staged)) ?? (await signerRefusal(u.signing, staged, app));
//? What the install at quit reads instead of checking: made as a download is staged, at the start for one an
//? earlier run left, and when a quit is asked for, before the quit hooks' time starts.
export const recheck = (u: Updater, staged: string) => {
  const refusal = stagedRefusal(u, staged, u.installed as string);
  refusal.catch(() => {});
  u.checked = { staged, refusal };
  return refusal;
};
export const checkWithin = (refusal: Promise<string | null>, ms: number): Promise<string | null | undefined> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ms)));
  return Promise.race([refusal, late]).finally(() => clearTimeout(timer));
};
export const dropChanged = (u: Updater, pending: NonNullable<State["pending"]>, why: string) => {
  u.reports.record("failed", pending, "verify");
  rmSync(dirname(pending.staged), { recursive: true, force: true });
  const latest = readState(u);
  if (latest.pending?.staged === pending.staged) latest.pending = undefined;
  writeState(u, latest);
  return `the downloaded ${pending.bundle} changed since it was checked (${why}); download it again`;
};

export const downloadRelease = async (u: Updater, ctx: DesktopContext): Promise<{ bundle: string }> => {
  const c = need(u);
  const app = u.installed as string;
  const awake = await stayAwake(u, ctx, "Downloading an update");
  //? What a failure from here on is reported under, once the release is one this app would take.
  let named: ReportedRelease | undefined;
  let step: ReportReason = "server";
  try {
    const release = await fetchRelease(u, c, readState(u));
    const { m } = release;
    const archive = m.archive as NonNullable<Manifest["archive"]>;
    const { newer, back, revoke } = decide(u, c, release, readState(u));
    revokeKeys(u, c, revoke);
    if (back) dropWithdrawn(u, m);
    const state = readState(u);
    if (!newer) throw new AkanNativeError("NOT_FOUND", "no newer release for this app");
    const olderMac = systemRefusal(u, m.minimumOs);
    if (olderMac) throw new AkanNativeError("NOT_ALLOWED", olderMac);
    named = { ...m, keyId: release.signer };
    const refusal = typeof m.server === "boolean" ? serverRefusal(u, m.server, app) : null;
    if (refusal) throw new AkanNativeError("NOT_ALLOWED", refusal);
    if (state.pending?.bundle === m.bundle && existsSync(state.pending.staged)) return { bundle: m.bundle };
    //? Unpacked beside the app, where the swap is a rename. An app installed where this user cannot write is
    //? updated by its installer, which is no failure to report, and finding that out must not cost a download.
    const staging = `${app}.update-${m.bundle}`;
    try {
      rmSync(staging, { recursive: true, force: true });
      mkdirSync(staging, { recursive: true });
    } catch (error) {
      if (!u.unwritableTold) {
        u.unwritableTold = true;
        console.warn(
          `[akan-native] updates: cannot write beside ${app}; install new releases with the installer`,
          error,
        );
      }
      named = undefined;
      throw new AkanNativeError(
        "NOT_ALLOWED",
        `${dirname(app)} is not writable: install the release with its installer`,
      );
    }
    // The release tar: a delta from ours if we can, else the whole archive.
    let tar: Uint8Array | null = null;
    const patch = patchFor(u, m, state);
    if (patch) {
      try {
        const gz = await fetchBytes(`${releases(c)}/${patch.url}`, patch.size, ctx);
        if (sha256(gz) !== patch.sha256) throw new Error("delta hash");
        tar = applyDelta(
          readFileSync(join(u.dir, "app", `${patch.from}.tar`)),
          Bun.gunzipSync(gz as Uint8Array<ArrayBuffer>),
        );
      } catch (error) {
        console.warn("[akan-native] updates: delta failed, downloading the whole release", error);
        tar = null;
      }
    }
    if (!tar) {
      step = "download";
      const gz = await fetchBytes(`${releases(c)}/${archive.url}`, archive.size, ctx);
      step = "verify";
      if (sha256(gz) !== archive.gzSha256)
        throw new AkanNativeError("INTERNAL", "the release archive does not match its hash");
      tar = Bun.gunzipSync(gz as Uint8Array<ArrayBuffer>);
    }
    step = "verify";
    if (sha256(tar) !== archive.sha256) throw new AkanNativeError("INTERNAL", "the release does not match its hash");

    // Unpack next to the app and check it before anything points at it.
    step = "disk";
    const tarFile = join(staging, "release.tar");
    writeFileSync(tarFile, tar);
    const run = async (cmd: string[]) => {
      const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
      const [err, code] = await Promise.all([new Response(p.stderr).text(), p.exited]);
      if (code !== 0) throw new AkanNativeError("INTERNAL", `${basename(cmd[0] ?? "")} failed: ${err.trim()}`);
    };
    // bsdtar is in Windows since 10 (System32\tar.exe).
    await run([tarBinary(), "-xf", tarFile, "-C", staging]);
    rmSync(tarFile);
    //? The release's app is named for its build; the installed one may be named otherwise (the installer's /D=,
    //? a renamed .app), and the swap gives it the installed one's name.
    step = "verify";
    const unpacked = readdirSync(staging);
    const staged = unpacked.length === 1 ? join(staging, unpacked[0] as string) : "";
    if (!staged || !existsSync(u.executableIn(staged)))
      throw new AkanNativeError("INTERNAL", `the release is not one app with ${u.exeName}`);
    const id = appIdOf(staged, u.mac);
    if (id !== c.app)
      throw new AkanNativeError("INTERNAL", `the release is ${id || "not an akan-native app"}, not ${c.app}`);
    // The manifest signature already vouches for the bytes; macOS also checks the code signature, and an app
    // signed by a team or with Authenticode takes only its own signer's release (Linux packages: CLI-9).
    const codesign = await codesignProblem(u.signing, staged);
    if (codesign) throw new AkanNativeError("INTERNAL", codesign);
    const otherSigner = await signerRefusal(u.signing, staged, app);
    const laterMacos = systemRefusal(u, minimumOsOf(staged, u.mac));
    const unpackedRefusal = otherSigner ?? laterMacos ?? serverRefusal(u, carries(u, staged), app);
    if (unpackedRefusal) {
      step = otherSigner ? "signer" : laterMacos ? "manifest" : "server";
      rmSync(staging, { recursive: true, force: true });
      const latest = readState(u);
      fail(latest, m.bundle, unpackedRefusal);
      writeState(u, latest);
      throw new AkanNativeError("NOT_ALLOWED", unpackedRefusal);
    }
    //? setChannel() while this downloaded: the release is of the channel the device left.
    if (need(u).channel !== c.channel) {
      rmSync(staging, { recursive: true, force: true });
      throw new AkanNativeError("CANCELLED", "the channel changed during the download");
    }
    step = "disk";
    flushTree(staged);

    // Keep this release's tar for the next delta, and only that one.
    mkdirSync(join(u.dir, "app"), { recursive: true });
    for (const name of readdirSync(join(u.dir, "app"))) rmSync(join(u.dir, "app", name), { force: true });
    writeFileSync(join(u.dir, "app", `${archive.sha256}.tar`), tar);
    //? Read again: a trial confirmed while this downloaded must not be written back as unconfirmed.
    const latest = readState(u);
    latest.pending = {
      bundle: m.bundle,
      sequence: m.sequence,
      version: m.version,
      tar: archive.sha256,
      build: m.build as number,
      ...(release.signer ? { keyId: release.signer } : {}),
      staged,
    };
    writeState(u, latest);
    u.reports.record("downloaded", latest.pending);
    u.checked = { staged, refusal: Promise.resolve(null) };
    return { bundle: m.bundle };
  } catch (error) {
    u.reports.failed(error, named, step);
    throw error;
  } finally {
    awake();
  }
};
//? One download at a time, the background one included: a call while one runs is answered with it.
export const download = async (u: Updater, ctx: DesktopContext) => {
  notRollingBack(u);
  u.downloading ??= downloadRelease(u, ctx).finally(() => {
    u.downloading = null;
  });
  return u.downloading;
};
