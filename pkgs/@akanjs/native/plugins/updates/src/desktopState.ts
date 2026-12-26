import { createHash } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from "node:fs";
import { uptime } from "node:os";
import { basename, dirname, join } from "node:path";
import { errorCode } from "../../../packages/core/src/errors.ts";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { isUpdatePublicKey } from "../../../packages/core/src/kernel.ts";
import { relaunchAfterExit, type RelaunchOptions } from "../../../packages/desktop/src/relaunch.ts";
import { createUpdateReports, macosVersion, type ReportedRelease, type ReportReason } from "./reports.ts";
import { runSignatureTool, type SignatureTool } from "./signer.ts";

export interface UpdatesConfig {
  app: string;
  platform: string;
  nativeApi: string | null;
  embeddedSequence: number;
  url: string;
  /** 2: envelopes signed by any key of `publicKeys`; absent, the v1 pair signed by `publicKey`. */
  protocol?: number;
  /** v2: the keys of updates.publicKeys this build trusts, revoked ones left out. */
  publicKeys?: string[];
  /** The first of updates.publicKeys, the one key v1 trusts. */
  publicKey?: string;
  /** v2: updates.target, which a release must name; absent, it must name none. */
  target?: string;
  channel: string;
  readyTimeout: number;
  /** false (updates.automatic): no check in the background, and nothing installed as the app quits. */
  automatic?: boolean;
  /** Windows (updates.windowsSigners): SHA-1 thumbprints a release's Authenticode certificate must be one of. */
  windowsSigners?: string[];
  /** updates.report.url: where what became of each release is posted (reports.ts). */
  reportUrl?: string;
}

export interface Entry {
  bundle: string;
  sequence: number;
  version: string;
  /** sha256 of the release tar (the base of the next delta). */
  tar: string;
  /** embeddedSequence of that release's app: tells whether the running app is it. */
  build: number;
  /** v2: the keyId that signed it; absent, the first of updates.publicKeys, which signs the v1 pair. */
  keyId?: string;
}

export type Trial = Entry & {
  previous: string;
  attempts: number;
  pid?: number;
  boot?: number;
  session?: string;
  from?: number;
  staged?: string;
};

export interface State {
  current?: Entry;
  pending?: Entry & { staged: string };
  /**
   * `pid` and `boot` (when the system started, s): the process running the trial, so a second instance of the app
   * leaves it alone. `session`: what its server records a migration under (ctx.server.session). `from` (Windows, where
   * a helper swaps after the app exited): the build that applied it, which is still what runs when the swap failed,
   * with the release still at `staged`. macOS and Linux exchange the two folders: a kill right after leaves the
   * replaced app at `staged`.
   */
  trial?: Trial;
  failed: string[];
  /** Why each release in `failed` was failed. */
  reasons?: Record<string, string>;
  /** Tries of a release that failed for a reason that may pass (MAX_STRIKES). */
  strikes?: Record<string, number>;
  rolledBack?: string;
  /** A rollback whose moves may not have happened: the failed build, while it still runs, makes them again. */
  rollback?: { build: number; previous: string; to: string; attempts: number; session?: string };
  /** embeddedSequence of the build installed here: another one means the app was installed again. */
  installed?: number;
  /** setChannel(): the manifest read over updates.json's `channel`. */
  channel?: string;
  /** v2: keyIds a verified manifest revoked, for good: reset() keeps them. */
  revokedKeys?: string[];
}

export interface Manifest {
  schema: number;
  kind: string;
  app: string;
  platform: string;
  channel: string;
  sequence: number;
  bundle: string;
  version: string;
  build?: number;
  arch?: string;
  archive?: { sha256: string; url: string; size: number; gzSha256: string };
  patches?: { from: string; url: string; sha256: string; size: number }[];
  /** Whether the release carries a server (resources/server.json); a manifest published before it says nothing. */
  server?: boolean;
  /** macOS: the first version the release's app opens on; a manifest published before it says nothing. */
  minimumOs?: string;
  target?: string;
  revokeKeys?: string[];
  resetSequence?: boolean;
  /** Schema 2: Unix seconds after which the manifest is refused (updates.expiresIn); absent, it never expires. */
  expiresAt?: number;
}

/** Why a release on trial is put back, as its report says it; only `server` may pass at another try. */
export type Undone = "timeout" | "relaunch" | "server";

/** A verified manifest and, in protocol v2, the keyId of its envelope's signer. */
export interface Release {
  m: Manifest;
  signer: string | null;
}

/**
 * How long a new release's carried server may take to answer ready before its trial clock starts anyway: a first
 * run scans every file with a cold transpiler cache and migrates the databases, on a PC that may be slow. The
 * launcher's own wait (READY_TIMEOUT, 8 s) only decides when the window opens.
 */
export const SERVER_BOOT_ALLOWANCE = 120_000;
/** A server whose init throws answered ready first: its release is confirmed only once it stayed up this long. */
export const SERVER_SETTLE = 5_000;
/** Tries of a release whose server did not come up, or whose Windows swap did not happen, before it is failed. */
export const MAX_STRIKES = 3;
/** The first background check, after a launch's own work: its server's first boot, the trial of a new release. */
export const AUTO_CHECK_DELAY = 30_000;
export const AUTO_CHECK_INTERVAL = 60 * 60_000;

export const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
export const keyIdOf = (publicKey: string) => sha256(Buffer.from(publicKey, "base64")).slice(0, 16);

/** Whether a process exists (signal 0 only checks; EPERM means it exists but is not ours). */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) === "EPERM";
  }
}

/** When the system started, in seconds: a PID recorded under another boot names another process now. */
export const bootTime = () => Math.round(Date.now() / 1000 - uptime());

/** fsync of a file, or of a folder on macOS and Linux; Windows flushes only a handle opened for writing. */
export function flush(path: string, folder = false): void {
  if (folder && process.platform === "win32") return;
  let fd: number | undefined;
  try {
    fd = openSync(path, folder || process.platform !== "win32" ? "r" : "r+");
    fsyncSync(fd);
  } catch {
    // Best effort: what cannot be opened for it is as durable as the OS makes it anyway.
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * The running app, from the executable path: macOS <App>.app/Contents/MacOS/<exe>, Windows and
 * Linux the folder of <exe> with resources/ (packages/desktop/src/ffi.ts resolvePaths).
 */
function appPath(mac: boolean): string | null {
  const exeDir = dirname(process.execPath);
  if (!mac) return existsSync(join(exeDir, "resources", "boot.json")) ? exeDir : null;
  const app = dirname(dirname(exeDir));
  return basename(exeDir) === "MacOS" && app.endsWith(".app") ? app : null;
}

export const resourcesOf = (app: string, mac: boolean) =>
  mac ? join(app, "Contents", "Resources") : join(app, "resources");

const plistValue = (app: string, key: string): string => {
  const plist = join(app, "Contents", "Info.plist");
  const { success, stdout } = Bun.spawnSync(["/usr/bin/plutil", "-extract", key, "raw", "-o", "-", plist]);
  return success ? stdout.toString().trim() : "";
};

export function appIdOf(app: string, mac: boolean): string {
  if (mac) return plistValue(app, "CFBundleIdentifier");
  try {
    const boot = JSON.parse(readFileSync(join(resourcesOf(app, mac), "boot.json"), "utf8")) as {
      app?: { id?: string };
    };
    return boot.app?.id ?? "";
  } catch {
    return "";
  }
}

export function readConfig(app: string | null, mac: boolean): UpdatesConfig | null {
  const path = app ? join(resourcesOf(app, mac), "updates.json") : "";
  if (!app || !existsSync(path)) return null;
  const c = JSON.parse(readFileSync(path, "utf8")) as UpdatesConfig;
  if (typeof c.url !== "string") return null;
  return (c.protocol === 2 ? Array.isArray(c.publicKeys) : typeof c.publicKey === "string") ? c : null;
}

export interface DesktopUpdatesOptions {
  platform?: NodeJS.Platform;
  /** The installed app; the running one by default. */
  app?: string | null;
  /** Its updates.json; read from `app` by default. */
  config?: UpdatesConfig | null;
  /** The executable's file name inside an app; the running one's by default. */
  exeName?: string;
  relaunch?(
    exe: string,
    moves: [string, string][],
    recover?: RelaunchOptions["recover"],
    start?: boolean,
  ): Promise<void>;
  serverBootAllowance?: number;
  serverSettle?: number;
  autoCheckDelay?: number;
  autoCheckInterval?: number;
  /** Runs codesign (macOS) or PowerShell (Windows) on a signature; runSignatureTool by default. */
  signatureTool?: SignatureTool;
  /** The Mac's own version; read from the system by default. */
  macosVersion?: string;
}

export interface Updater {
  readonly platform: NodeJS.Platform;
  readonly mac: boolean;
  readonly windows: boolean;
  readonly exeName: string;
  readonly installed: string | null;
  readonly config: UpdatesConfig | null;
  readonly relaunch: NonNullable<DesktopUpdatesOptions["relaunch"]>;
  readonly allowance: number;
  readonly settleTime: number;
  readonly autoCheckDelay: number;
  readonly autoCheckInterval: number;
  /** The executable inside an app with the running one's name. */
  readonly executableIn: (app: string) => string;
  readonly signing: {
    mac: boolean;
    windows: boolean;
    tool: SignatureTool;
    pins: string[];
    executableIn: (app: string) => string;
  };
  readonly reports: ReturnType<typeof createUpdateReports>;
  readonly macosVersion: string;
  readonly refusalsTold: Set<string>;
  dir: string;
  onTrial: boolean;
  //? From the moves of a rollback until this process exits: an apply now would move the failed release back.
  rollingBack: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  autoTimer: ReturnType<typeof setTimeout> | undefined;
  downloading: Promise<{ bundle: string }> | null;
  unwritableTold: boolean;
  autoFailureTold: boolean;
  quitting: boolean;
  serverAnswered: Promise<string | null>;
  //? What the install at quit reads instead of checking: made as a download is staged, at the start for one an
  //? earlier run left, and when a quit is asked for, before the quit hooks' time starts.
  checked: { staged: string; refusal: Promise<string | null> } | undefined;
}

export const createUpdater = (options: DesktopUpdatesOptions): Updater => {
  const platform = options.platform ?? process.platform;
  const mac = platform === "darwin";
  const windows = platform === "win32";
  const exeName = options.exeName ?? basename(process.execPath);
  const installed = options.app !== undefined ? options.app : appPath(mac);
  const config = options.config !== undefined ? options.config : readConfig(installed, mac);
  const executableIn = (app: string) => (mac ? join(app, "Contents", "MacOS", exeName) : join(app, exeName));
  return {
    platform,
    mac,
    windows,
    exeName,
    installed,
    config,
    relaunch:
      options.relaunch ?? ((exe, moves, recover, start = true) => relaunchAfterExit(exe, moves, { recover, start })),
    allowance: options.serverBootAllowance ?? SERVER_BOOT_ALLOWANCE,
    settleTime: options.serverSettle ?? SERVER_SETTLE,
    autoCheckDelay: options.autoCheckDelay ?? AUTO_CHECK_DELAY,
    autoCheckInterval: options.autoCheckInterval ?? AUTO_CHECK_INTERVAL,
    executableIn,
    signing: {
      mac,
      windows,
      tool: options.signatureTool ?? runSignatureTool,
      pins: config?.windowsSigners ?? [],
      executableIn,
    },
    reports: createUpdateReports({ url: config?.reportUrl, platform }),
    macosVersion: options.macosVersion ?? (mac ? macosVersion() : ""),
    refusalsTold: new Set<string>(),
    dir: "",
    onTrial: false,
    rollingBack: false,
    timer: undefined,
    autoTimer: undefined,
    downloading: null,
    unwritableTold: false,
    autoFailureTold: false,
    quitting: false,
    serverAnswered: Promise.resolve(null),
    checked: undefined,
  };
};

export const statePath = (u: Updater) => join(u.dir, "state.json");
export const parseState = (path: string): State | null => {
  try {
    const s = JSON.parse(readFileSync(path, "utf8")) as State;
    return { ...s, failed: Array.isArray(s.failed) ? s.failed : [] };
  } catch {
    return null;
  }
};
//? A state.json a power cut left unreadable falls back to the one it replaced, never to nothing: nothing forgets
//? the trial to roll back and the releases already refused.
export const readState = (u: Updater): State =>
  parseState(statePath(u)) ?? parseState(`${statePath(u)}.bak`) ?? { failed: [] };
export const writeState = (u: Updater, state: State) => {
  mkdirSync(u.dir, { recursive: true });
  const path = statePath(u);
  const failed = state.failed.slice(-20);
  const reasons = state.reasons
    ? Object.fromEntries(Object.entries(state.reasons).filter(([bundle]) => failed.includes(bundle)))
    : undefined;
  const tmp = `${path}.tmp`;
  const fd = openSync(tmp, "w");
  try {
    writeSync(fd, JSON.stringify({ ...state, failed, reasons }));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  if (existsSync(path)) renameSync(path, `${path}.bak`);
  renameSync(tmp, path);
  flush(u.dir, true);
};
export const need = (u: Updater, state?: State): UpdatesConfig => {
  if (!u.config)
    throw new AkanNativeError(
      "UNSUPPORTED",
      "updates are not configured (akan-native.config.ts `updates`, a built app)",
    );
  const { channel } = state ?? readState(u);
  return channel ? { ...u.config, channel } : u.config;
};
/** `entry` when the running app is that release (installed by an update), not another build. */
export const ifRunning = <E extends Entry>(u: Updater, entry: E | undefined): E | undefined =>
  entry && u.config && entry.build === u.config.embeddedSequence ? entry : undefined;
export const runningIs = (u: Updater, entry: Entry | undefined) => ifRunning(u, entry) !== undefined;
export const signerOf = (c: UpdatesConfig, entry: Entry) => entry.keyId ?? (c.publicKey ? keyIdOf(c.publicKey) : "");
/** v2: keyIds of the trusted keys this build holds, each with its key. */
export const ring = (c: UpdatesConfig) =>
  new Map((c.publicKeys ?? []).filter(isUpdatePublicKey).map((key) => [keyIdOf(key), key]));
/**
 * The sequence a release must pass: the running one's (on trial or not, confirmed or not), the binary's own when it
 * runs none or one a revoked key signed, which sets no bar (kernel.ts updateDecision).
 */
export const runningSequence = (u: Updater, c: UpdatesConfig, state: State) => {
  const running = ifRunning(u, state.trial) ?? ifRunning(u, state.current);
  if (!running || state.revokedKeys?.includes(signerOf(c, running))) return c.embeddedSequence;
  return running.sequence;
};
/**
 * Whether a downloaded release may still be applied. v2 as the phones decide it: newer than the binary's own and
 * signed by a key it still trusts, since updateDecision compared it with what ran when it was downloaded, and with a
 * revocation's resetSequence it may be older than that.
 */
export const applicable = (u: Updater, c: UpdatesConfig, state: State, entry: Entry) =>
  entry.build !== c.embeddedSequence &&
  (c.protocol === 2
    ? entry.sequence > c.embeddedSequence &&
      ring(c).has(signerOf(c, entry)) &&
      !state.revokedKeys?.includes(signerOf(c, entry))
    : entry.sequence > runningSequence(u, c, state));
export const notRollingBack = (u: Updater) => {
  if (u.rollingBack)
    throw new AkanNativeError(
      "NOT_ALLOWED",
      "the release on trial is being rolled back: the app restarts into the previous one",
    );
};

export const fail = (state: State, bundle: string, why: string) => {
  if (!state.failed.includes(bundle)) state.failed.push(bundle);
  state.reasons = { ...state.reasons, [bundle]: why };
  if (state.strikes) delete state.strikes[bundle];
};
/** One more failed try of `bundle`: true once it had `limit` of them, which makes it a failed release. */
export const strike = (state: State, bundle: string, why: string, limit = MAX_STRIKES): boolean => {
  const tries = (state.strikes?.[bundle] ?? 0) + 1;
  if (tries < limit) {
    state.strikes = { ...state.strikes, [bundle]: tries };
    return false;
  }
  fail(state, bundle, limit > 1 ? `${why} (${tries} tries)` : why);
  return true;
};
/** The error of a release refused before any of it is downloaded, which its reports name under `reason`. */
export const refused = (u: Updater, reason: ReportReason, release: ReportedRelease, message: string) => {
  u.reports.record("failed", release, reason);
  return new AkanNativeError("INTERNAL", message);
};
export const entryOf = ({ bundle, sequence, version, tar, build, keyId }: Entry): Entry => ({
  bundle,
  sequence,
  version,
  tar,
  build,
  ...(keyId ? { keyId } : {}),
});

export const carries = (u: Updater, app: string) => existsSync(join(resourcesOf(app, u.mac), "server.json"));
//? Taking the carried server away moves the pages to the build's own backend URL, and adding one starts them on an
//? empty local database: either way the app's data changes place, which an update must not do.
export const serverRefusal = (u: Updater, release: boolean, app: string) =>
  release === carries(u, app)
    ? null
    : `the release ${release ? "carries a server, and this app does not" : "carries no server, and this app does"}; install it instead`;

const isOlder = (version: string, than: string) => {
  const have = version.split(".").map(Number);
  for (const [i, part] of than.split(".").map(Number).entries())
    if ((have[i] ?? 0) !== part) return (have[i] ?? 0) < part;
  return false;
};
//? LaunchServices opens no app whose LSMinimumSystemVersion is later than the Mac: installed, the release would take
//? the working app's place and never open again.
export const systemRefusal = (u: Updater, minimumOs: string | undefined) =>
  u.macosVersion && minimumOs && isOlder(u.macosVersion, minimumOs)
    ? `the release opens on macOS ${minimumOs} and later, and this Mac has ${u.macosVersion}; update macOS first`
    : null;
export const minimumOsOf = (app: string, mac: boolean) => (mac ? plistValue(app, "LSMinimumSystemVersion") : "");
