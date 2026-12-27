// The server a desktop app carries (akanjs `native.desktop.server`; docs/architecture.md §3.3).
// resources/server holds its files and resources/server.json its entry and env. The plugin host
// starts it as a child of this executable run as Bun (BUN_BE_BUN), on a loopback port fixed for the
// session: the page's init script names the port and is fixed at akan_native_run. The main thread
// cannot own the child, since no JavaScript runs there after that call.
//
// - The child gets none of the shell's environment but a few system variables: an app started by
//   `akan start-desktop` carries the CLI's AKAN_PUBLIC_*, PORT and the like. The app's own bin folder
//   comes first on its PATH, a PATH in server.json included.
// - Bun as a CLI reads .env and bunfig.toml from its working folder (<server data>, writable by
//   any process of the user) and installs missing packages; the flags turn all three off. It trusts
//   only its own CA list unless told to use the system's, which is where an organisation's CAs are.
// - The port of the last session comes first, so a URL registered somewhere stays valid while it is
//   free. A server that exits before its first ready, while the page has not been handed its URL,
//   is started again on that port if it is still free, else on a fresh one: another program may have taken it.
// - A crash restarts it on the same port, 1 s → 30 s apart; MAX_FAILURES in a row give up (server.json
//   `restart`: another count, or "forever" for a screen nobody attends). Before its first ready it is restarted
//   BOOT_RESTART_DELAY apart, so a server that cannot boot gives up while the window still waits for it
//   (READY_TIMEOUT) and the page opens with the alert, not with a URL nobody answers; one that never gives up
//   falls back to the 1 s → 30 s schedule after MAX_FAILURES fast tries.
// - server.json `watchdog`: a ready server is asked its health route every intervalMs; `failures` missed answers
//   in a row are a hang, and it is killed and restarted as if it had crashed.
// - A `file.resolve` request names a grant the file picker gave the page (forServer); the answer is
//   the path the user picked, or an error for a grant this app never gave (grants.ts).
// - A `secret.request` gets, sets or removes one of the server's secrets (secretStore.ts, akanjs NativeSecret).
//   They are kept apart from the page's secure-storage plugin, so no page script reads them.
// - Quit: an IPC shutdown, then SIGKILL after STOP_GRACE. If the shell dies first, the child sees its
//   IPC channel close and stops itself (akanjs AkanServer); on Windows Bun's job object ends it at once.
// - Whatever the server started that is still there once it exited is ended with it: on macOS and Linux
//   through the process group it leads, on Windows through a job object of its own (processJob.ts).
//   When the shell dies first, the helper of processGroup.ts or the job object ends all of it.
// - Its standard error, and its standard output until it is ready, also go to <server data>/runtime/logs/
//   server-output.log: a server that fails before it listens has written nothing to its own log file yet.

import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { join } from "node:path";
import { CRASH_UPLOAD_ENV, NO_CRASH_UPLOAD } from "./crashUpload.ts";
import { resolveGrant } from "./grants.ts";
import type { DesktopServerState, DesktopServerStatus } from "./plugin.ts";
import { createReaper, endGroup, REAP_GRACE } from "./processGroup.ts";
import { createProcessJob } from "./processJob.ts";
import type { SecretStore } from "./secretStore.ts";
import { takeBackDatabase } from "./serverData.ts";
import { ServerOutputLog } from "./serverOutputLog.ts";
import { type ServerPolicy, serverPolicyOf } from "./serverPolicy.ts";

export interface ServerManifest extends ServerPolicy {
  /** The file in resources/server that starts the server. */
  entry: string;
  env: Record<string, string>;
}

/** Answered by the server's own process, solo or behind its gateway, without a database round trip. */
export const HEALTH_PATH = "/_akan/app/health";

/** Set by the launcher at every start, so desktop.server.env may not name them (cli lib/desktop-server.ts). */
export const LAUNCHER_ENV_KEYS = [
  "BUN_BE_BUN",
  "BUN_RUNTIME_TRANSPILER_CACHE_PATH",
  "PORT",
  "JWT_SECRET",
  "AKAN_LISTEN_HOST",
  "AKAN_ALLOWED_HOSTS",
  "AKAN_SQLITE_DIR",
  "AKAN_WORKSPACE_ROOT",
  "AKAN_RUNTIME_DIR",
  "AKAN_SHELL_SESSION",
] as const;

const SYSTEM_ENV_KEYS = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LANG",
  "LC_ALL",
  "TZ",
  "SystemRoot",
  "WINDIR",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "XDG_RUNTIME_DIR",
  //? The desktop session, for a `bin` tool that opens the screen, the audio server or the session bus. An X
  //? display of a GDM session refuses a client without its XAUTHORITY cookie.
  "DISPLAY",
  "XAUTHORITY",
  "WAYLAND_DISPLAY",
  "DBUS_SESSION_BUS_ADDRESS",
  "PULSE_SERVER",
  "PULSE_COOKIE",
  "PULSE_RUNTIME_PATH",
  "XDG_SESSION_TYPE",
  "XDG_CURRENT_DESKTOP",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "XDG_DATA_HOME",
  "XDG_DATA_DIRS",
  "SystemDrive",
  "ProgramData",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "ProgramW6432",
  "CommonProgramFiles",
  "PATHEXT",
  "ComSpec",
  "PSModulePath",
  "USERNAME",
  "USERDOMAIN",
  "COMPUTERNAME",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "NODE_USE_SYSTEM_CA",
  "SSL_CERT_FILE",
  CRASH_UPLOAD_ENV,
];

/** How long the window waits for the server; after that it opens and the first calls may fail. */
export const READY_TIMEOUT = 8000;
/** Within the onQuit budget (lifecycle.ts QUIT_HOOK_TIMEOUT, 2 s). */
export const STOP_GRACE = 1500;
export const MAX_FAILURES = 5;
/** Between restarts of a server that has not been ready yet: MAX_FAILURES of them end well within READY_TIMEOUT. */
export const BOOT_RESTART_DELAY = 250;
/** A run that stayed up this long was healthy: its crash starts the count again. */
export const HEALTHY_RUN = 60_000;

export interface ServerProcess {
  readonly exited: Promise<number | null>;
  send(message: unknown): void;
  kill(signal?: NodeJS.Signals): void;
  /** Signals what is left of what the server started; on Windows the first call ends all of it, whatever the signal. */
  killGroup?(signal: NodeJS.Signals): void;
}

export interface SpawnOptions {
  cwd: string;
  env: Record<string, string>;
  onMessage(message: unknown): void;
  onLine(line: string, stream: "stdout" | "stderr"): void;
}

export interface DesktopServerOptions {
  resources: string;
  /** Where the server keeps everything: its working folder, databases, logs, secret (paths.ts serverDataDir). */
  dataDir: string;
  manifest: ServerManifest;
  /** The app's executables (resources/bin), first on the server's PATH. */
  binDir?: string | null;
  /** This run of the app (DesktopServerStatus.session). */
  session?: string;
  execPath?: string;
  env?: Record<string, string | undefined>;
  spawn?(argv: string[], options: SpawnOptions): ServerProcess;
  /** A free loopback port: `preferred` when it is free. */
  freePort?(preferred?: number): Promise<number>;
  /** The server gave up: MAX_FAILURES crashes in a row, or it could not start at all. */
  onGiveUp?(message: string): void;
  /** Every change of `state`. */
  onState?(state: DesktopServerState): void;
  readyTimeout?: number;
  stopGrace?: number;
  /** `paced`: the 1 s → 30 s schedule, once the server was ready or it failed MAX_FAILURES times before that. */
  restartDelay?(failures: number, paced: boolean): number;
  now?(): number;
  /** Whether the server at `url` answers its health route; the watchdog's question. */
  probe?(url: string, timeoutMs: number): Promise<boolean>;
  /** The store a `secret.request` reaches; without one each is answered with an error. */
  secrets?: Pick<SecretStore, "get" | "set" | "remove">;
}

export interface DesktopServer {
  /**
   * The server's URL, once it is ready or readyTimeout passed (it keeps starting then), or at once when it gave up.
   * Never throws: a server that cannot start still has a loopback URL, so the page's calls fail on this PC.
   */
  start(): Promise<{ url: string; ready: boolean }>;
  /** Settles once: true at the first ready, false when the server gave up or stopped before that. */
  readonly ready: Promise<boolean>;
  /** Where the server is now; `ready` only tells the first answer. */
  readonly state: DesktopServerState;
  stop(): Promise<void>;
}

/**
 * What plugins see of the server (ctx.server) from their setup on: the plugin host starts it only after that.
 * `migrates`: the server data folder of an app whose server migrates its database.
 */
export function createServerStatus({ migrates }: { migrates?: string } = {}) {
  let settle = (_ready: boolean) => {};
  const ready = new Promise<boolean>((resolve) => (settle = resolve));
  const started = Promise.withResolvers<string | null>();
  let state: DesktopServerState = "starting";
  let url: string | null = null;
  const listeners = new Set<(state: DesktopServerState) => void>();
  let running: Pick<DesktopServer, "stop"> | undefined;
  let session = randomUUID() as string;
  const status: DesktopServerStatus = {
    ready,
    get url() {
      return url;
    },
    startedAt: started.promise,
    get session() {
      return session;
    },
    resume(earlier) {
      if (earlier) session = earlier;
    },
    async takeBack(taken) {
      if (migrates === undefined) return false;
      //? A rollback that fails leaves this run going on: its server drops the copy of any run but its own.
      status.resume(taken);
      //? Before the record is read: a server still copying its database would go on to migrate it.
      await running?.stop();
      return await takeBackDatabase(migrates, taken);
    },
    get state() {
      return state;
    },
    onState(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  const setState = (next: DesktopServerState) => {
    if (next === state) return;
    state = next;
    for (const listener of listeners) {
      try {
        listener(next);
      } catch (error) {
        console.error("[akan-native] a server state listener failed", error);
      }
    }
  };
  const follow = (server: DesktopServer) => {
    running = server;
    void server.ready.then(settle);
  };
  const setUrl = (answersAt: string | null) => {
    url = answersAt;
    started.resolve(answersAt);
  };
  return { status, settle: (value: boolean) => settle(value), setState, setUrl, follow };
}

export function readServerManifest(resources: string): ServerManifest | null {
  const file = join(resources, "server.json");
  if (!existsSync(file)) return null;
  const raw = JSON.parse(readFileSync(file, "utf8")) as {
    entry?: unknown;
    env?: unknown;
    restart?: unknown;
    watchdog?: unknown;
  };
  if (typeof raw.entry !== "string" || !raw.entry) throw new Error(`${file}: entry must name a file`);
  const env = Object.fromEntries(
    Object.entries((raw.env ?? {}) as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  //? The build checked it (cli desktop-server.ts); a policy that is wrong here is left out, never a launch refused.
  return { entry: raw.entry, env, ...serverPolicyOf(raw).policy };
}

export function serverArgv(execPath: string, resources: string, entry: string): string[] {
  return [
    execPath,
    "--no-env-file",
    "--no-install",
    "--use-system-ca",
    `--config=${join(resources, "server.bunfig.toml")}`,
    join(resources, "server", entry),
  ];
}

/**
 * `key`'s value in `env`. Windows names a variable in any case (`Path`), and the plugin host's copy of process.env
 * matches a name only in the case it has, where the process's own env ignores case.
 */
export function envValue(
  env: Record<string, string | undefined>,
  key: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (env[key] !== undefined || platform !== "win32") return env[key];
  const name = Object.keys(env).find((candidate) => candidate.toUpperCase() === key.toUpperCase());
  return name === undefined ? undefined : env[name];
}

/** `dir` first on a PATH, once: a relaunched app inherits the PATH its predecessor already extended. */
export function pathWithFirst(
  dir: string,
  path: string | undefined,
  platform: NodeJS.Platform = process.platform,
): string {
  if (!path) return dir;
  const separator = platform === "win32" ? ";" : ":";
  const [first] = path.split(separator);
  const same = platform === "win32" ? first?.toLowerCase() === dir.toLowerCase() : first === dir;
  return same ? path : `${dir}${separator}${path}`;
}

export function serverEnv(
  manifest: ServerManifest,
  {
    port,
    secret,
    dataDir,
    env,
    binDir = null,
    session,
    platform = process.platform,
  }: {
    port: number;
    secret: string;
    dataDir: string;
    env: Record<string, string | undefined>;
    binDir?: string | null;
    session?: string;
    platform?: NodeJS.Platform;
  },
): Record<string, string> {
  const system: Record<string, string> = {};
  for (const key of SYSTEM_ENV_KEYS) {
    const value = envValue(env, key, platform);
    if (value === undefined) continue;
    //? Windows variables have one name whatever its case: http_proxy is HTTP_PROXY, twice in one block.
    if (platform === "win32" && Object.keys(system).some((k) => k.toUpperCase() === key.toUpperCase())) continue;
    system[key] = value;
  }
  system[CRASH_UPLOAD_ENV] ||= NO_CRASH_UPLOAD;
  if (platform === "win32")
    for (const key of Object.keys(manifest.env))
      for (const name of Object.keys(system)) if (name.toUpperCase() === key.toUpperCase()) delete system[name];
  const merged = { ...system, ...manifest.env };
  return {
    ...merged,
    ...(binDir ? { PATH: pathWithFirst(binDir, merged.PATH, platform) } : {}),
    BUN_BE_BUN: "1",
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: join(dataDir, "runtime", "transpiler-cache"),
    PORT: String(port),
    AKAN_LISTEN_HOST: "127.0.0.1",
    AKAN_ALLOWED_HOSTS: `127.0.0.1:${port},localhost:${port}`,
    JWT_SECRET: secret,
    AKAN_SQLITE_DIR: join(dataDir, "db"),
    AKAN_WORKSPACE_ROOT: dataDir,
    AKAN_RUNTIME_DIR: join(dataDir, "runtime"),
    ...(session ? { AKAN_SHELL_SESSION: session } : {}),
  };
}

/** One random secret per installation, readable by its owner only: outside operationMode local akanjs derives none. */
export function jwtSecret(dataDir: string): string {
  const file = join(dataDir, "jwt.secret");
  if (existsSync(file)) {
    const kept = readFileSync(file, "utf8").trim();
    if (kept) {
      //? A file an older build or a copy left group- or world-readable is narrowed too (a no-op on Windows,
      //? where the folder in the user's profile is what keeps other accounts out).
      try {
        chmodSync(file, 0o600);
      } catch {
        // Not this user's file: reading it worked, and narrowing it is not ours to do.
      }
      return kept;
    }
  }
  const secret = randomBytes(32).toString("base64url");
  writeFileSync(file, secret, { mode: 0o600 });
  chmodSync(file, 0o600);
  return secret;
}

async function probeHealth(url: string, timeoutMs: number): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    await response.body?.cancel().catch(() => {});
    return response.ok;
  } catch {
    return false;
  }
}

export function restartDelay(failures: number, paced = true): number {
  return paced ? Math.min(1000 * 2 ** (failures - 1), 30_000) : BOOT_RESTART_DELAY;
}

const listenOn = (port: number) =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(port, "127.0.0.1", () => {
      const address = probe.address();
      const bound = typeof address === "object" && address ? address.port : 0;
      probe.close(() => (bound ? resolve(bound) : reject(new Error("no loopback port"))));
    });
  });

const answers = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect({ host: "127.0.0.1", port });
    const done = (answered: boolean) => {
      socket.destroy();
      resolve(answered);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.setTimeout(500, () => done(false));
  });

//? macOS and Windows let 127.0.0.1:P bind beside another program's wildcard *:P, whose clients then reach this
//? server instead: a port something already answers on is taken, whatever the bind says.
const loopbackPort = async (preferred?: number) => {
  const kept = preferred && !(await answers(preferred)) ? await listenOn(preferred).catch(() => 0) : 0;
  return kept || listenOn(0);
};

const validPort = (port: number) => Number.isInteger(port) && port > 0 && port < 65536;

/** The port the last session's server was ready on (`<server data>/port`), if any. */
export function lastPort(dataDir: string): number | undefined {
  try {
    const port = Number(readFileSync(join(dataDir, "port"), "utf8").trim());
    return validPort(port) ? port : undefined;
  } catch {
    return undefined;
  }
}

export const pipeLines = async (stream: ReadableStream<Uint8Array>, onLine: (line: string) => void) => {
  const decoder = new TextDecoder();
  let pending = "";
  for await (const chunk of stream) {
    const lines = (pending + decoder.decode(chunk, { stream: true })).split(/\r?\n/);
    pending = lines.pop() ?? "";
    for (const line of lines) onLine(line);
  }
  if (pending) onLine(pending);
};

let reaper: ReturnType<typeof createReaper> | undefined;

const spawnServer = (argv: string[], { cwd, env, onMessage, onLine }: SpawnOptions): ServerProcess => {
  const posix = process.platform !== "win32";
  const proc = Bun.spawn(argv, {
    cwd,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    windowsHide: true,
    //? Its own session and process group: what it starts can be found and ended after it (killGroup). Never on
    //? Windows, where it would take the server out of Bun's job object, which ends it with the app.
    detached: posix,
    ipc: (message) => onMessage(message),
  });
  //? Bun's job lets what the server's children start leave it silently, so the server gets a job of its own.
  const job = posix ? null : createProcessJob(proc.pid);
  if (posix) (reaper ??= createReaper(REAP_GRACE)).add(proc.pid);
  const logFailure = (error: unknown) => console.error("[akan-native] reading the server's output failed", error);
  pipeLines(proc.stdout, (line) => onLine(line, "stdout")).catch(logFailure);
  pipeLines(proc.stderr, (line) => onLine(line, "stderr")).catch(logFailure);
  return {
    exited: proc.exited,
    send: (message) => proc.send(message),
    kill: (signal) => proc.kill(signal),
    killGroup: (signal) => {
      if (!posix) {
        job?.terminate();
        job?.release();
        return;
      }
      endGroup(proc.pid, signal);
      if (signal === "SIGKILL") reaper?.drop(proc.pid);
    },
  };
};

function answerGrant(child: ServerProcess, { id, grant }: { id?: unknown; grant?: unknown }) {
  const found = resolveGrant(grant);
  try {
    child.send(
      found
        ? { type: "file.resolved", id, path: found.path, mode: found.mode }
        : { type: "file.resolved", id, error: "no file was granted under this id" },
    );
  } catch {
    // The server exited after it asked: nobody waits for the answer, and the plugin host must not end with it.
  }
}

interface SecretRequest {
  id?: unknown;
  op?: unknown;
  key?: unknown;
  value?: unknown;
}

async function secretAnswer(
  secrets: DesktopServerOptions["secrets"],
  { op, key, value }: SecretRequest,
): Promise<{ value?: string | null; error?: string }> {
  if (!secrets) return { error: "this app keeps no secrets for its server" };
  if (typeof key !== "string" || !key) return { error: "a secret's key must be a non-empty string" };
  try {
    if (op === "get") return { value: await secrets.get(key) };
    if (op === "remove") {
      await secrets.remove(key);
      return {};
    }
    if (op !== "set") return { error: `no secret operation ${JSON.stringify(op)}` };
    if (typeof value !== "string") return { error: "a secret's value must be a string" };
    await secrets.set(key, value);
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

async function answerSecret(child: ServerProcess, secrets: DesktopServerOptions["secrets"], request: SecretRequest) {
  const answer = await secretAnswer(secrets, request);
  try {
    child.send({ type: "secret.answer", id: request.id, ...answer });
  } catch {
    // The server exited after it asked: nobody waits for the answer, and the plugin host must not end with it.
  }
}

//* One class, however long: a restart, a stop, a give-up and the watchdog each turn on state the others change.
class CarriedServer implements DesktopServer {
  readonly ready: Promise<boolean>;
  readonly #options: DesktopServerOptions;
  readonly #spawn: NonNullable<DesktopServerOptions["spawn"]>;
  readonly #now: () => number;
  readonly #pickPort: NonNullable<DesktopServerOptions["freePort"]>;
  readonly #probe: NonNullable<DesktopServerOptions["probe"]>;
  readonly #argv: string[];
  readonly #grace: number;
  readonly #maxFailures: number;
  readonly #output: ServerOutputLog;
  #env: Record<string, string> = {};
  #secret = "";
  #port = 0;
  #proc: ServerProcess | null = null;
  #stopping = false;
  #gaveUp = false;
  #everReady = false;
  /** The page has the URL: the port no longer moves. */
  #handedOut = false;
  #failures = 0;
  #restartTimer: ReturnType<typeof setTimeout> | undefined;
  /** Groups of servers that crashed, until their SIGKILL: stop() sends it at once. */
  readonly #crashedGroups = new Set<NonNullable<ServerProcess["killGroup"]>>();
  #settleReady = (_ready: boolean) => {};
  #state: DesktopServerState = "starting";

  constructor(options: DesktopServerOptions) {
    const { manifest } = options;
    this.#options = options;
    this.#spawn = options.spawn ?? spawnServer;
    this.#now = options.now ?? (() => performance.now());
    this.#pickPort = options.freePort ?? loopbackPort;
    this.#probe = options.probe ?? probeHealth;
    this.#argv = serverArgv(options.execPath ?? process.execPath, options.resources, manifest.entry);
    this.#grace = options.stopGrace ?? STOP_GRACE;
    this.#maxFailures = manifest.restart === "forever" ? Infinity : (manifest.restart ?? MAX_FAILURES);
    this.#output = new ServerOutputLog(options.dataDir);
    this.ready = new Promise<boolean>((resolve) => (this.#settleReady = resolve));
  }

  get state(): DesktopServerState {
    return this.#state;
  }

  async start(): Promise<{ url: string; ready: boolean }> {
    const { dataDir } = this.#options;
    const kept = lastPort(dataDir);
    try {
      this.#port = await this.#pickPort(kept);
    } catch (error) {
      this.#port = kept ?? 0;
      console.error("[akan-native] no free loopback port for the server", error);
    }
    try {
      mkdirSync(dataDir, { recursive: true });
      this.#secret = jwtSecret(dataDir);
      this.#configure();
    } catch (error) {
      this.#handedOut = true;
      console.error("[akan-native] the app's server cannot start", error);
      this.#giveUp(
        `The app's server cannot start: ${error instanceof Error ? error.message : String(error)}. Its folder is ${dataDir}.`,
      );
      return { url: `http://127.0.0.1:${this.#port}`, ready: false };
    }
    await this.#launch();
    const timeout = this.#options.readyTimeout ?? READY_TIMEOUT;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), timeout)));
    const answer = await Promise.race([this.ready, late]);
    clearTimeout(timer);
    this.#handedOut = true;
    if (!answer && !this.#gaveUp)
      console.warn(`[akan-native] the server is not ready after ${timeout} ms; opening the window anyway`);
    return { url: `http://127.0.0.1:${this.#port}`, ready: answer };
  }

  async stop(): Promise<void> {
    this.#stopping = true;
    clearTimeout(this.#restartTimer);
    this.#settleReady(false);
    this.#setState("stopped");
    for (const group of this.#crashedGroups) group("SIGKILL");
    this.#crashedGroups.clear();
    const child = this.#proc;
    if (!child) return;
    try {
      child.send({ type: "shutdown", signal: "SIGTERM", killAt: Date.now() + this.#grace });
    } catch {
      // The channel closed with the child: exited is settling on its own.
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), this.#grace)));
    const done = await Promise.race([child.exited.then(() => true), late]);
    clearTimeout(timer);
    if (!done) child.kill("SIGKILL");
    child.killGroup?.("SIGKILL");
    //? Windows keeps a process's folder and files locked until it has exited, so stop() waits for that too.
    if (!done) await child.exited;
  }

  #setState(next: DesktopServerState): void {
    if (next === this.#state || this.#state === "stopped") return;
    this.#state = next;
    try {
      this.#options.onState?.(next);
    } catch (error) {
      console.error("[akan-native] the server's state handler failed", error);
    }
  }

  #configure(): void {
    const { manifest, dataDir, env, binDir, session } = this.#options;
    this.#env = serverEnv(manifest, {
      port: this.#port,
      secret: this.#secret,
      dataDir,
      env: env ?? process.env,
      binDir,
      session,
    });
  }

  /** One start of the server; a throw (the data folder removed meanwhile, no processes left) is one failure. */
  async #launch(): Promise<void> {
    if (this.#stopping || this.#gaveUp) return;
    try {
      if (!this.#everReady && !this.#handedOut && this.#failures > 0) {
        const fresh = await this.#pickPort(this.#port);
        if (this.#stopping || this.#gaveUp) return;
        if (!this.#handedOut && fresh !== this.#port) {
          this.#port = fresh;
          this.#configure();
        }
      }
      mkdirSync(this.#options.dataDir, { recursive: true });
      this.#run();
    } catch (error) {
      this.#failed(`could not start: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  #run(): void {
    const { dataDir, secrets } = this.#options;
    let readyAt: number | null = null;
    let unwatch = () => {};
    const child = this.#spawn(this.#argv, {
      cwd: dataDir,
      env: this.#env,
      onMessage: (message) => {
        const type = (message as { type?: unknown } | null)?.type;
        if (type === "file.resolve") return answerGrant(child, message as { id?: unknown; grant?: unknown });
        if (type === "secret.request") return void answerSecret(child, secrets, message as SecretRequest);
        if (type !== "ready" || readyAt !== null) return;
        readyAt = this.#now();
        this.#setState("up");
        unwatch = this.#watch(child);
        if (!this.#everReady) {
          this.#everReady = true;
          this.#settleReady(true);
        }
        try {
          writeFileSync(join(dataDir, "port"), String(this.#port));
        } catch {
          // The next session picks a port of its own.
        }
      },
      onLine: (line, stream) => {
        (stream === "stderr" ? console.error : console.info)(`[server] ${line}`);
        if (stream === "stderr" || readyAt === null) this.#output.record(line);
      },
    });
    this.#proc = child;
    child.exited.then(
      (code) => {
        unwatch();
        if (this.#proc === child) this.#proc = null;
        child.killGroup?.(this.#stopping ? "SIGKILL" : "SIGTERM");
        if (this.#stopping) return;
        const group = child.killGroup;
        if (group) {
          this.#crashedGroups.add(group);
          setTimeout(() => {
            this.#crashedGroups.delete(group);
            group("SIGKILL");
          }, this.#grace).unref?.();
        }
        if (readyAt !== null && this.#now() - readyAt >= HEALTHY_RUN) this.#failures = 0;
        this.#failed(`exited with ${code}`);
      },
      (error: unknown) => console.error("[akan-native] waiting for the server failed", error),
    );
  }

  //* A hung server still holds its port and its process: only a question it fails to answer tells it apart.
  #watch(child: ServerProcess): () => void {
    const { watchdog } = this.#options.manifest;
    if (!watchdog) return () => {};
    let missed = 0;
    let asking = false;
    const timer = setInterval(async () => {
      if (asking || this.#proc !== child || this.#stopping) return;
      asking = true;
      const url = `http://127.0.0.1:${this.#port}${HEALTH_PATH}`;
      const healthy = await this.#probe(url, Math.min(watchdog.intervalMs, 5000));
      asking = false;
      if (this.#proc !== child || this.#stopping) return;
      missed = healthy ? 0 : missed + 1;
      if (missed < watchdog.failures) return;
      const line = `[akan-native] the server missed ${missed} health checks in a row; killing it to restart`;
      console.error(line);
      this.#output.record(line);
      clearInterval(timer);
      child.kill("SIGKILL");
    }, watchdog.intervalMs);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  #failed(why: string): void {
    this.#failures++;
    const count = Number.isFinite(this.#maxFailures)
      ? `${this.#failures} of ${this.#maxFailures}`
      : `${this.#failures}`;
    const line = `[akan-native] the server ${why} (${count} in a row)`;
    console.error(line);
    this.#output.record(line);
    this.#setState(this.#everReady ? "restarting" : "starting");
    if (this.#failures >= this.#maxFailures)
      return this.#giveUp(
        `The app's server stopped ${this.#maxFailures} times in a row and is not restarted again. Its logs are in ${this.#output.folder}.`,
      );
    //? A server that never gives up and never boots must not spin at BOOT_RESTART_DELAY for the rest of the day.
    const paced = this.#everReady || this.#failures >= MAX_FAILURES;
    const delay = (this.#options.restartDelay ?? restartDelay)(this.#failures, paced);
    this.#restartTimer = setTimeout(() => void this.#launch(), delay);
  }

  #giveUp(message: string): void {
    this.#gaveUp = true;
    this.#settleReady(false);
    this.#setState("gaveUp");
    this.#output.record(`[akan-native] ${message}`);
    try {
      this.#options.onGiveUp?.(message);
    } catch (error) {
      console.error("[akan-native] the server's give-up handler failed", error);
    }
  }
}

export const createDesktopServer = (options: DesktopServerOptions): DesktopServer => new CarriedServer(options);
