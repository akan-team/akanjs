// The plugin host Worker of a desktop app (docs/architecture.md §3.3).
//
// Native code wakes this Worker through a threadsafe JSCallback (no data), the Worker drains
// the native queue with akan_native_poll, runs plugins and answers with akan_native_respond.
// Rules verified in docs/research/desktop-macos.md §1 Q3:
// - a Worker with an empty event loop exits, and calling its dead JSCallback segfaults the
//   process → keep the loop alive and clear the wake callback on exit
// - an uncaught exception ends the Worker silently (main is blocked) → catch everything

import { JSCallback } from "bun:ffi";
import { readFileSync, watch } from "node:fs";
import { join } from "node:path";
import { withCarriedServer } from "../../core/src/acl.ts";
import type { FileType } from "../../core/src/fileTypes.ts";
import type { AppInfo, ErrorCode, ResolvedAcl } from "../../core/src/index.ts";
import { aclCheck, AkanNativeError, loadAcl } from "../../core/src/index.ts";
import { CONSOLE_PLUGIN, ERROR_CODES, errorResponse, HOST_PLUGIN } from "../../core/src/protocol.ts";
import type { ListedShortcut } from "../../core/src/shortcuts.ts";
import { appBinFirst, createCommands } from "./commands.ts";
import { claimForPackage, linkArguments, registerDeepLinks } from "./deeplinks.ts";
import { createDispatcher, type Dispatcher, type DispatcherOptions, type HostServices } from "./dispatcher.ts";
import { createEnds, type DesktopEnds, endsDir } from "./ends.ts";
import { cstr, FRAME_EVENT, FRAME_HEADER, FRAME_IPC, openNative, resolvePaths } from "./ffi.ts";
import { fileArguments } from "./fileTypes.ts";
import { appWindows, createLifecycle, type Lifecycle } from "./lifecycle.ts";
import { forgetReminders } from "./notifications.ts";
import { appDataDir, appGroupDir, appLocalDataDir, reservedDirs, serverDataDir } from "./paths.ts";
import { bringToFront, type DesktopPlugin, useShellOpenLimit } from "./plugin.ts";
import { appLauncher, nextRelaunchDelay, relaunchAfterExit } from "./relaunch.ts";
import { replacedBy } from "./replaced.ts";
import { createSecretStore } from "./secretStore.ts";
import { createDesktopServer, createServerStatus, readServerManifest, type ServerManifest } from "./server.ts";
import { MIGRATE_ENV_KEY } from "./serverData.ts";
import { fileServing } from "./serving.ts";
import { shortcutArgument } from "./shortcuts.ts";

declare const self: Worker;

/** A drain handles at most this many frames, or runs this long, before it yields (see drain). */
export const DRAIN_FRAMES = 256;
export const DRAIN_MS = 4;

const decoder = new TextDecoder();
const encoder = new TextEncoder();
const JSON_TYPE = cstr("application/json");

interface NativeEvent {
  type: string;
  event?: string;
  url?: string;
  id?: number;
  ok?: boolean;
  result?: unknown;
  error?: string;
  [key: string]: unknown;
}

/**
 * A failed shell op. Ops may name the error code first ("UNSUPPORTED: no tray on this desktop");
 * other messages are about the arguments.
 */
export function shellError(message: string): AkanNativeError {
  const m = /^([A-Z_]+): ([\s\S]*)$/.exec(message);
  return m && ERROR_CODES.includes(m[1] as ErrorCode)
    ? new AkanNativeError(m[1] as ErrorCode, m[2]!)
    : new AkanNativeError("INVALID_ARGS", message);
}

/**
 * Shell ops a webview engine answers from its callback, which a page busy in a loop holds up: past this many ms they
 * fail with TIMEOUT. keychain.* outlast the shell's own five-minute wait for a keyring password (linux/keychain.rs
 * PROMPT_WAIT), so only one the shell never ran fails: a secret read must not hang the store's later reads.
 * Other ops answer at once or wait for a person (an alert, a file panel), so they have no deadline.
 */
export const SHELL_DEADLINES: Readonly<Record<string, number>> = {
  "externalView.evaluate": 30_000,
  "externalView.cdp": 30_000,
  "keychain.get": 360_000,
  "keychain.set": 360_000,
  "keychain.delete": 360_000,
};

export function createShellCalls(send: (id: number, json: string) => void, deadlines = SHELL_DEADLINES) {
  let seq = 0;
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: unknown): void }>();
  return {
    call(op: string, args: Record<string, unknown> = {}): Promise<unknown> {
      const id = ++seq;
      return new Promise<unknown>((resolve, reject) => {
        const ms = Object.hasOwn(deadlines, op) ? deadlines[op] : undefined;
        const timer =
          ms === undefined
            ? undefined
            : setTimeout(() => {
                if (pending.delete(id))
                  reject(new AkanNativeError("TIMEOUT", `${op} had no answer within ${ms / 1000} s`));
              }, ms);
        pending.set(id, {
          resolve: (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        });
        send(id, JSON.stringify({ ...args, op }));
      });
    },
    answer(id: number, ok: boolean, result: unknown, error: unknown): void {
      const call = pending.get(id);
      pending.delete(id);
      if (ok) call?.resolve(result);
      else call?.reject(shellError(String(error)));
    },
  };
}

interface ShellJson {
  quitOnLastWindowClosed?: boolean;
  deepLinks?: string[];
  localServices?: string[];
  serverOrigins?: string[];
  fileTypes?: FileType[];
  shortcuts?: ListedShortcut[];
  externalSchemes?: string[];
  appGroup?: string;
  recovery?: "errorPage" | "reload";
  devServer?: string;
  startPath?: string;
}

const devServerOf = (dev: boolean, shell: ShellJson) =>
  dev && shell.devServer ? { url: shell.devServer, startPath: shell.startPath ?? "/" } : null;

const askOpenedUrls = () =>
  new Promise<string[]>((resolve) => {
    const answer = (event: MessageEvent) => {
      const data = event.data as { type?: string; urls?: string[] };
      if (data?.type !== "openedUrls") return;
      self.removeEventListener("message", answer);
      resolve(data.urls ?? []);
    };
    self.addEventListener("message", answer);
    self.postMessage({ type: "openedUrls" });
  });

type Native = ReturnType<typeof openNative>["symbols"];
type Shell = (op: string, args?: Record<string, unknown>) => Promise<unknown>;
type NativeListeners = Map<string, Set<(event: NativeEvent) => void>>;

interface HostBoot {
  app: AppInfo;
  dev?: boolean;
  acl?: unknown;
  plugins?: Record<string, unknown>;
  windowed?: Record<string, string[]>;
}

interface HostCounters {
  /** Web content processes that ended (the self-test's $host.gone). */
  gone: number;
  /** Why the shell did not end the page's process as $host.crash asked. */
  crashRefused?: string;
  /** $host.hang calls that were cancelled (the self-test's cancel check). */
  cancels: number;
}

function readBoot(resources: string): { boot: HostBoot; acl: ResolvedAcl | null } {
  const boot = JSON.parse(readFileSync(join(resources, "boot.json"), "utf8")) as HostBoot;
  // A malformed ACL denies every call (fail-closed, acl.ts loadAcl); none means everything is allowed.
  const { acl, problem: aclProblem } = loadAcl(boot);
  if (aclProblem)
    console.error(
      `[akan-native] boot.json: the capabilities cannot be read (${aclProblem}); every plugin call is denied`,
    );
  return { boot, acl };
}

// Windows (SH-6), from native events: which exist, and by last focus (most recent first).
function windowTracker() {
  const windows = new Set<number>([1]);
  let focusOrder: number[] = [1];
  const track = (event: NativeEvent) => {
    const window = typeof event.window === "number" ? event.window : 1;
    if (event.type !== "window") return;
    if (event.event === "created") windows.add(window);
    else if (event.event === "destroyed") {
      windows.delete(window);
      focusOrder = focusOrder.filter((w) => w !== window);
    } else if (event.event === "focused" && event.value === true)
      focusOrder = [window, ...focusOrder.filter((w) => w !== window)];
  };
  return { windows, track, focusOrder: () => focusOrder.filter((w) => windows.has(w)) };
}

function readServer(resources: string, dataDir: string) {
  // Read before the plugins' setup, which may ask whether the app carries a server (ctx.server).
  let manifest: ServerManifest | null = null;
  let manifestProblem: unknown;
  try {
    manifest = readServerManifest(resources);
  } catch (error) {
    manifestProblem = error;
  }
  const migrates = manifest?.env[MIGRATE_ENV_KEY] ? dataDir : undefined;
  const serverStatus = manifest !== null || manifestProblem !== undefined ? createServerStatus({ migrates }) : null;
  return { manifest, manifestProblem, serverStatus, dataDir };
}

function hostBuiltins(host: {
  acl: ResolvedAcl | null;
  boot: HostBoot;
  shell: Shell;
  counters: HostCounters;
  windows: Set<number>;
  nativeListeners: NativeListeners;
  served: ReadonlyMap<string, string | null>;
  ends: DesktopEnds | null;
  dispatcher: () => Dispatcher;
}): NonNullable<HostServices["builtins"]> {
  const { acl, boot, shell, counters, windows, nativeListeners, served, ends } = host;
  let crash: Timer | undefined;
  return {
    // Page console forwarding (dev builds, WV-3): print, do not dispatch.
    //? One stream and one tag per line, `[page<+><#window> <level>]`: the akan CLI reads the level back from it
    //? (devkit NativeAppLine), and `+` keeps a stack trace's lines with the message they belong to.
    [CONSOLE_PLUGIN](req, window) {
      const message = (req.args as { message?: string } | undefined)?.message ?? "";
      const scope = window === 1 ? "" : `#${window}`;
      const lines = message.replace(/\n+$/, "").split("\n");
      console.info(lines.map((line, i) => `[page${i === 0 ? "" : "+"}${scope} ${req.method}] ${line}`).join("\n"));
    },
    // Shell built-ins the page runtime calls (window.print, plugins.md D8), and the self-test's echo.
    async [HOST_PLUGIN](req, window, signal) {
      if (req.method === "print") {
        if (!aclCheck(acl, "core", "print", window).allowed) {
          throw new AkanNativeError(
            "NOT_ALLOWED",
            "window.print() is not allowed by the app's capabilities (core:deny-print)",
          );
        }
        await shell("webview.print", { window });
        return;
      }
      // What an earlier run ended with (packages/core/src/ends.ts).
      if (req.method === "ends") return { ends: (await ends?.read()) ?? [] };
      if (req.method === "endsSent") {
        const at = (req.args as { at?: unknown } | undefined)?.at;
        ends?.sent(Array.isArray(at) ? at.filter((time) => typeof time === "number") : []);
        return;
      }
      if (req.method === "crash" && boot.dev) {
        // Dev builds: ends this window's web content process (N2); the shell loads the page again. `after` ms, which a
        // later call puts off and null takes back, so that the self-test also gets past a page that stands still.
        const { after = 100 } = (req.args as { after?: number | null } | undefined) ?? {};
        clearTimeout(crash);
        if (after === null) return;
        crash = setTimeout(
          () =>
            void shell("webview.crashForTest", { window }).catch((e: unknown) => {
              counters.crashRefused = String(e);
            }),
          after,
        );
        return;
      }
      if (req.method === "gone" && boot.dev) return { count: counters.gone, refused: counters.crashRefused };
      // Dev builds: a burst of coalescing $host.tick events, then the answer (the coalesce check).
      if (req.method === "burst" && boot.dev) {
        const count = Number((req.args as { count?: number } | undefined)?.count ?? 0);
        for (let n = 0; n < count; n++) host.dispatcher().emitTo(window, HOST_PLUGIN, "tick", { n });
        return { sent: count };
      }
      // Dev builds: the shell's wake budget counters (the self-test's K-idle check).
      if (req.method === "stats" && boot.dev) return await shell("debug.stats");
      // Dev builds: never answers by itself; counts its cancellation (v1.1 cancel check).
      if (req.method === "hang" && boot.dev)
        return new Promise((resolve) =>
          signal.addEventListener(
            "abort",
            () => {
              counters.cancels++;
              resolve(undefined);
            },
            { once: true },
          ),
        );
      // Dev builds: table sizes for the document churn check (K13).
      if (req.method === "info" && boot.dev) {
        let listeners = 0;
        for (const set of nativeListeners.values()) listeners += set.size;
        return {
          windows: windows.size,
          cancels: counters.cancels,
          stats: { ...host.dispatcher().stats(), files: served.size, nativeListeners: listeners },
        };
      }
      if (req.method === "echo" && boot.dev) {
        // Dev builds: answers, then sends an event right after the answer (the bridge order check).
        setTimeout(() => host.dispatcher().emitTo(window, HOST_PLUGIN, "echo", req.args), 0);
        return req.args;
      }
      throw new AkanNativeError("NOT_FOUND", `unknown host method ${req.method}`);
    },
  };
}

function onNativeEventOf(nativeListeners: NativeListeners): NonNullable<HostServices["onNativeEvent"]> {
  return (type, listener) => {
    let set = nativeListeners.get(type);
    if (!set) {
      set = new Set();
      nativeListeners.set(type, set);
    }
    set.add(listener);
    return () => set!.delete(listener);
  };
}

function serverAlerts(shell: Shell, appName: string) {
  //? The shell takes an op only once akan_native_run runs, after the launch phase: an alert raised before that (a
  //? server that cannot start) waits for the first frame the shell sends. An event the host makes itself (a cold
  //? start's deep link, openLinks) may come before akan_native_run and says nothing about the shell.
  let shellRunning = false;
  const heldAlerts: string[] = [];
  const serverAlert = (message: string) => {
    if (!shellRunning) {
      heldAlerts.push(message);
      return;
    }
    void shell("alert.show", {
      title: appName,
      message,
      buttons: [{ title: "OK" }],
      tag: "akan-server",
    }).catch((error: unknown) => console.error("[akan-native] cannot show the server alert", error));
  };
  return {
    serverAlert,
    running: () => shellRunning,
    shellStarted: () => {
      shellRunning = true;
      for (const message of heldAlerts.splice(0)) serverAlert(message);
    },
  };
}

/**
 * A link or a file the app is opened with brings its window forward, which may be hidden or minimized. On Windows a
 * clicked notification does too: macOS brings the app forward for one by itself. Until its first page is there the shell
 * holds the window back, so this waits too.
 */
export function forwardWhenOpened(
  front: () => Promise<void>,
  platform: NodeJS.Platform = process.platform,
): (event: Pick<NativeEvent, "type" | "event">) => void {
  const page = Promise.withResolvers<void>();
  return ({ type, event }) => {
    if (type === "pageLoad" && event === "finished") page.resolve();
    if (type === "opened" || (platform === "win32" && type === "notification" && event === "action"))
      page.promise
        .then(front)
        .catch((error: unknown) => console.error("[akan-native] cannot bring the window forward", error));
  };
}

function nativeEventHandler(host: {
  shellCalls: ReturnType<typeof createShellCalls>;
  trackWindows: (event: NativeEvent) => void;
  nativeListeners: NativeListeners;
  dispatcher: () => Dispatcher;
  lifecycle: Lifecycle;
  counters: HostCounters;
  shellConfig: ShellJson;
  app: AppInfo;
  ends: DesktopEnds | null;
}): (event: NativeEvent) => void {
  const { shellCalls, nativeListeners, lifecycle, counters, shellConfig } = host;
  // Once per process: the browser process ends for every window at once, and each window reports it.
  let browserExitHandled = false;
  const relaunchAfterBrowserExit = () => {
    if (browserExitHandled) return;
    browserExitHandled = true;
    const delayMs = nextRelaunchDelay(join(appLocalDataDir(host.app.id), "akan-native-relaunch.json"));
    if (delayMs === null) {
      console.error("[akan-native] the webview's browser process kept ending after each relaunch; the app stops here");
      void lifecycle.quit(1);
      return;
    }
    relaunchAfterExit(appLauncher(), [], { delayMs, msix: host.app.packagedAs === "msix" })
      .then(() => lifecycle.quit(0))
      .catch((error: unknown) => console.error("[akan-native] cannot relaunch the app", error));
  };

  return (event: NativeEvent) => {
    if (event.type === "shellReply" && typeof event.id === "number") {
      shellCalls.answer(event.id, event.ok === true, event.result, event.error);
      return;
    }
    host.trackWindows(event);
    // A snapshot: a listener may add or remove listeners (a source that stops itself).
    for (const listener of [...(nativeListeners.get(event.type) ?? [])]) {
      try {
        listener(event);
      } catch (error) {
        console.error(`[akan-native] native event listener for ${event.type} failed`, error);
      }
    }
    const dispatcher = host.dispatcher();
    const window = typeof event.window === "number" ? event.window : 1;
    if (event.type === "pageLoad" && event.event === "started") dispatcher.reset(window);
    // The page's web content process ended (N2): its document is gone; the shell loads it again.
    else if (event.type === "webview" && event.event === "processTerminated") {
      counters.gone++;
      host.ends?.pageEnded(String(event.reason));
      console.error(`[akan-native] window ${window}: the page's process ended (${String(event.reason)})`);
      dispatcher.reset(window);
      // desktop.recovery "reload": every window lost its page for good; the shell quits by itself if this fails.
      if (event.reason === "browserExited" && shellConfig.recovery === "reload") relaunchAfterBrowserExit();
    } else if (event.type === "window" && event.event === "destroyed") dispatcher.reset(window);
    else if (event.type === "window" && event.event === "closeRequested") void lifecycle.closeRequested(window);
    else if (event.type === "quitRequested")
      void lifecycle.requestQuit(event.reason === "session" ? "session" : "user");
    // SIGTERM (lib.rs sigterm): no veto, but the onQuit hooks run (window-state, single-instance).
    else if (event.type === "signal") void lifecycle.quit(0);
    else if (event.type === "external") console.info(`[akan-native] opened in the browser: ${event.url}`);
  };
}

function nativeDrain(
  native: Native,
  dispatcher: Dispatcher,
  onEvent: (event: NativeEvent) => void,
  alerts: ReturnType<typeof serverAlerts>,
): () => void {
  const respond = (reqId: bigint, status: number, body: unknown) => {
    const bytes = encoder.encode(JSON.stringify(body));
    native.akan_native_respond(reqId, status, JSON_TYPE, bytes, bytes.length);
  };

  const onIpc = async (reqId: bigint, body: Uint8Array, window: number) => {
    respond(reqId, 200, await dispatcher.handle(decoder.decode(body), window));
  };

  let buffer = new Uint8Array(64 * 1024);
  // A drain yields after DRAIN_FRAMES frames or DRAIN_MS so that timers, promise reactions and the
  // answers it started run in between (architecture review stage 5). akan_native_poll clears the wake flag,
  // so the rest is picked up by a continuation, not by the next wake.
  let continuation: ReturnType<typeof setTimeout> | null = null;
  const drain = () => {
    const started = performance.now();
    for (let frames = 0; ; frames++) {
      if (frames >= DRAIN_FRAMES || performance.now() - started > DRAIN_MS) {
        if (continuation === null)
          continuation = setTimeout(() => {
            continuation = null;
            drain();
          }, 0);
        return;
      }
      const size = native.akan_native_poll(buffer, buffer.length);
      if (size === 0) return;
      if (size > buffer.length) {
        buffer = new Uint8Array(Math.max(size, buffer.length * 2));
        continue;
      }
      if (!alerts.running()) alerts.shellStarted();
      const view = new DataView(buffer.buffer, buffer.byteOffset, size);
      const kind = view.getUint8(0);
      const reqId = view.getBigUint64(1, true);
      const webview = view.getUint32(9, true);
      const body = buffer.slice(FRAME_HEADER, size); // copy: the buffer is reused
      try {
        if (kind === FRAME_IPC) {
          onIpc(reqId, body, webview || 1).catch((error) => {
            console.error("[akan-native] bridge call failed", error);
            respond(reqId, 500, errorResponse(0, "INTERNAL", String(error)));
          });
        } else if (kind === FRAME_EVENT) {
          onEvent(JSON.parse(decoder.decode(body)));
        }
      } catch (error) {
        // One bad message must not end the drain (or the Worker).
        console.error("[akan-native] native message failed", error);
        if (kind === FRAME_IPC) respond(reqId, 500, errorResponse(0, "INTERNAL", String(error)));
      }
    }
  };
  return drain;
}

function serverStarter(host: {
  server: ReturnType<typeof readServer>;
  boot: HostBoot;
  resources: string;
  binDir: string | null;
  shell: Shell;
  serverAlert: (message: string) => void;
  lifecycle: Lifecycle;
}): () => Promise<Record<string, string> | undefined> {
  const { boot, shell, serverAlert, lifecycle } = host;
  const { manifest, manifestProblem, serverStatus, dataDir } = host.server;
  //? A page of an app that carries a server always gets a loopback URL, even one nothing answers: without it the page
  //? would call the backend its bundle was built for, and a desktop app would read and write another copy's data.
  return async (): Promise<Record<string, string> | undefined> => {
    if (!serverStatus) return undefined;
    const dev = boot.dev === true;
    try {
      if (!manifest) throw manifestProblem;
      const server = createDesktopServer({
        resources: host.resources,
        dataDir,
        manifest,
        binDir: host.binDir,
        session: serverStatus.status.session,
        //? A store of its own, never the page's secure-storage one; a debug build's never touches the release app's.
        secrets: createSecretStore({
          service: `${boot.app.id}.akan-native.${dev ? "server-debug" : "server"}-secrets`,
          file: join(dataDir, "secure-storage.json"),
          label: `${boot.app.name} ${dev ? "debug server" : "server"} secrets`,
          shell,
        }),
        onGiveUp: serverAlert,
        onState: serverStatus.setState,
      });
      serverStatus.follow(server);
      lifecycle.onQuit(() => server.stop());
      const { url, ready } = await server.start();
      serverStatus.setUrl(url);
      console.info(`[akan-native] server ${ready ? "ready" : "not ready"} on ${url}`);
      return { PUBLIC_AKAN_SERVER_URL: url };
    } catch (error) {
      console.error("[akan-native] the app's server could not start", error);
      serverStatus.settle(false);
      serverStatus.setUrl(null);
      serverStatus.setState("gaveUp");
      serverAlert(`The app's server cannot start: ${error instanceof Error ? error.message : String(error)}`);
      return { PUBLIC_AKAN_SERVER_URL: "http://127.0.0.1:0" };
    }
  };
}

function listenToProcess(native: Native, wake: JSCallback): void {
  native.akan_native_set_wake(wake.ptr);
  process.on("exit", () => native.akan_native_set_wake(null)); // never leave a dead callback behind
  process.on("uncaughtException", (error) =>
    console.error("[akan-native] uncaught exception in the plugin host", error),
  );
  process.on("unhandledRejection", (error) =>
    console.error("[akan-native] unhandled rejection in the plugin host", error),
  );
}

// akan-native dev: the CLI rewrites Resources/app in place; reload the page when it does.
function reloadOnDevChange(appDir: string, windows: Set<number>, emitJs: (window: number, js: string) => void): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(appDir, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const window of windows) emitJs(window, "location.reload()");
    }, 150);
  });
}

// D6 on Windows and Linux (deeplinks.ts): a link is a launch argument, delivered like macOS's Event::Opened.
const argumentOpener =
  (schemes: readonly string[], fileTypes: readonly FileType[], onEvent: (event: NativeEvent) => void) =>
  (args: readonly string[], cwd = process.cwd()) => {
    const shortcut = shortcutArgument(args);
    if (shortcut !== null) return onEvent({ type: "shortcut", shortcut });
    const links = linkArguments(args, schemes);
    const urls = links.length || !fileTypes.length ? links : fileArguments(args, cwd);
    if (urls.length) onEvent({ type: "opened", urls });
  };

export function startHost(plugins: DesktopPlugin[]): void {
  const paths = resolvePaths();
  const binDir = appBinFirst(paths.resources);
  const lib = openNative(paths.lib);
  const native = lib.symbols;
  // One limit for every external open (L0): the page's links (shell) and the plugins' (here).
  useShellOpenLimit(() => native.akan_native_external_open_allowed() === 1);
  const { boot, acl } = readBoot(paths.resources);

  const emitJs = (window: number, js: string) => native.akan_native_emit(window, cstr(js));
  const tracker = windowTracker();
  const counters: HostCounters = { gone: 0, cancels: 0 };
  /** FileRefs served now (K13). */
  const served = new Map<string, string | null>();

  // Shell commands (window plugin, …) are answered by "shellReply" events.
  const shellCalls = createShellCalls((id, json) => native.akan_native_shell(BigInt(id), cstr(json)));
  const nativeListeners: NativeListeners = new Map();
  const shell = shellCalls.call;

  // Quit and close sequence (plugins.md D4). shell.json carries desktop.quitOnLastWindowClosed.
  const shellConfig = JSON.parse(readFileSync(join(paths.resources, "shell.json"), "utf8")) as ShellJson;
  const deepLinkSchemes = (shellConfig.deepLinks ?? []).map((s) => s.toLowerCase());
  const { fileTypes = [], shortcuts = [] } = shellConfig;
  const openLinks = argumentOpener(deepLinkSchemes, fileTypes, (event) => onEvent(event));
  const onNativeEvent = onNativeEventOf(nativeListeners);
  const forward = forwardWhenOpened(() => bringToFront(shell));
  onNativeEvent("pageLoad", forward);
  onNativeEvent("opened", forward);
  onNativeEvent("notification", forward);
  const dataDir = appDataDir(boot.app.id);
  const localDir = appLocalDataDir(boot.app.id);
  const notifier = { app: boot.app, appDataDir: dataDir, appLocalDataDir: localDir, shell };
  onNativeEvent("init", () => void forgetReminders(notifier, plugins));
  const lifecycle = createLifecycle({
    quitOnLastWindowClosed: shellConfig.quitOnLastWindowClosed !== false,
    exit(code) {
      dispatcher.reset();
      native.akan_native_quit(code);
    },
    cancelSessionEnd: () => native.akan_native_quit_cancel(),
    hideWindow: (window) => shell("window.hide", { window }),
    destroyWindow: (window) => shell("window.destroy", { window }),
    windows: async () => appWindows((await shell("window.list")) as { id: number; auxiliary?: boolean }[]),
  });

  const ends = boot.dev ? null : createEnds({ dir: endsDir(boot.app.id), app: boot.app });
  if (ends) lifecycle.onQuit(ends.quit);

  const server = readServer(paths.resources, serverDataDir(boot.app.id, boot.dev === true));
  const access: DispatcherOptions = { acl, declarations: boot.plugins, windowed: boot.windowed };
  const dispatcher = createDispatcher(
    plugins,
    {
      app: boot.app,
      replacedBy: replacedBy(join(paths.resources, "boot.json"), boot.app),
      dev: boot.dev === true,
      devServer: devServerOf(boot.dev === true, shellConfig),
      appDataDir: dataDir,
      appLocalDataDir: localDir,
      appGroupDir: shellConfig.appGroup ? appGroupDir(shellConfig.appGroup) : null,
      binDir,
      commands: createCommands({ binDir }),
      server: server.serverStatus?.status ?? null,
      openedUrls: askOpenedUrls,
      emit(window, message) {
        emitJs(window, `window.__AKAN_NATIVE__&&window.__AKAN_NATIVE__.receive(${JSON.stringify(message)})`);
      },
      builtins: hostBuiltins({
        acl,
        boot,
        shell,
        counters,
        windows: tracker.windows,
        nativeListeners,
        served,
        ends,
        dispatcher: () => dispatcher,
      }),
      focusOrder: tracker.focusOrder,
      ...fileServing(
        {
          register: (id, path, mime) => native.akan_native_register_file(cstr(id), cstr(path), cstr(mime)),
          unregister: (id) => native.akan_native_unregister_file(cstr(id)) === 1,
        },
        reservedDirs(boot.app.id),
        served,
      ),
      shell,
      deepLinkSchemes,
      localServices: shellConfig.localServices ?? [],
      fileTypes,
      shortcuts,
      externalSchemes: shellConfig.externalSchemes ?? [],
      serverOrigins: shellConfig.serverOrigins ?? [],
      openLinks,
      openPage: (path) => onEvent({ type: "opened", urls: path === null ? [] : [path] }),
      onNativeEvent,
      lifecycle,
    },
    access,
  );

  const alerts = serverAlerts(shell, boot.app.name);
  const onEvent = nativeEventHandler({
    shellCalls,
    trackWindows: tracker.track,
    nativeListeners,
    dispatcher: () => dispatcher,
    lifecycle,
    counters,
    shellConfig,
    app: boot.app,
    ends,
  });
  const drain = nativeDrain(native, dispatcher, onEvent, alerts);
  const wake = new JSCallback(drain, { args: [], returns: "void", threadsafe: true });
  listenToProcess(native, wake);
  if (boot.dev && process.env.AKAN_NATIVE_DEV_WATCH === "1") reloadOnDevChange(paths.appDir, tracker.windows, emitJs);
  // JSCallback does not keep the event loop alive.
  setInterval(() => {}, 2 ** 31 - 1);
  const startServer = serverStarter({
    server,
    boot,
    resources: paths.resources,
    binDir,
    shell,
    serverAlert: alerts.serverAlert,
    lifecycle,
  });
  // The main thread creates the window (or exits) once the launch phase is over. The server starts
  // after it: a second instance handing over to the first (single-instance) must not open its data.
  void dispatcher.launched
    .then(async (launch) => {
      if (typeof launch.exit === "number") ends?.quit();
      const env = typeof launch.exit === "number" ? undefined : await startServer();
      if (acl && env?.PUBLIC_AKAN_SERVER_URL) access.acl = withCarriedServer(acl, env.PUBLIC_AKAN_SERVER_URL);
      self.postMessage({ type: "ready", ...launch, ...(env ? { env } : {}) });
      if (typeof launch.exit === "number") return;
      // A cold start by deep link or file (Windows, Linux); the app or incoming plugin keeps it for the page (C2).
      openLinks(process.argv.slice(2));
      const links = boot.app.packagedAs
        ? claimForPackage(boot.app.id, deepLinkSchemes)
        : registerDeepLinks(boot.app, deepLinkSchemes, {
            icon: join(paths.resources, "icon.png"),
            types: fileTypes,
            shortcuts,
          });
      links.catch((error) => console.warn("[akan-native] cannot register the deep link schemes and file types", error));
    })
    .catch((error: unknown) => console.error("[akan-native] the launch phase failed", error));
}
