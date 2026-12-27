// Routes bridge requests to desktop plugins. Pure TypeScript, no FFI, so it is unit tested.

import { mkdirSync } from "node:fs";
import type { FileType } from "../../core/src/fileTypes.ts";
import type { AppInfo, CallScope, FileRef, ResolvedAcl } from "../../core/src/index.ts";
import { aclCheck, AkanNativeError, listenItem } from "../../core/src/index.ts";
import { declares, externalSchemes } from "../../core/src/kernel.ts";
import {
  BRIDGE_PLUGIN,
  type BridgeEvent,
  type BridgeRequest,
  type BridgeResponse,
  errorResponse,
  LISTEN,
  type ListenArgs,
  okResponse,
  UNLISTEN,
  validateRequest,
} from "../../core/src/protocol.ts";
import type { ListedShortcut } from "../../core/src/shortcuts.ts";
import { isBackgroundPage } from "./background.ts";
import { createCommands, type DesktopCommands } from "./commands.ts";
import {
  bridgeOp,
  cancelled,
  own,
  type PageDocuments,
  pageDocuments,
  type PageEvents,
  pageEvents,
  type PageTables,
  pageTables,
  stopSource,
} from "./documents.ts";
import type { Lifecycle } from "./lifecycle.ts";
import type {
  DesktopContext,
  DesktopPlugin,
  DesktopServerStatus,
  Launch,
  NativeEvent,
  RegisterFileOptions,
} from "./plugin.ts";

export { CallIds } from "./documents.ts";

/** How long the window waits for one plugin's setup. */
export const SETUP_TIMEOUT_MS = 3000;

/**
 * How long the launch waits for a gate plugin's setup. A gate decides whether this launch runs at all, so passing it
 * by on time starts what the losing launch must not: a second app's server on the same data (single-instance).
 */
export const GATE_TIMEOUT_MS = 30_000;

/**
 * How long a page's call to a plugin whose setup is still running (it outlasted SETUP_TIMEOUT_MS)
 * waits for it before it is answered INTERNAL with `retryable`.
 */
export const SETUP_WAIT_MS = 5000;

/** What in akan.config.ts opens a method that its plugin's `defaultPermissions` leave out. */
const OPENED_BY: Record<string, string> = {
  "print.sendFile": "native.desktop.print.sendFile",
  "print.sendRaw": "native.desktop.print.sendRaw",
};

export interface HostServices {
  app: AppInfo;
  /** replaced.ts replacedBy; an app that no package upgrades has none. */
  replacedBy?: DesktopContext["replacedBy"];
  dev?: boolean;
  devServer?: { url: string; startPath: string } | null;
  appDataDir: string;
  /** paths.ts appLocalDataDir; appDataDir when not given. */
  appLocalDataDir?: string;
  /** paths.ts appGroupDir, or null. */
  appGroupDir?: string | null;
  /** desktop.bin in the app's resources, or null. */
  binDir?: string | null;
  /** ctx.userPath, resolveCommand and spawn; made for `binDir` when not given. */
  commands?: DesktopCommands;
  /** The carried server (resources/server.json), or null. */
  server?: DesktopServerStatus | null;
  /** Sends an event (numbered for its document) to a window's page. */
  emit(window: number, message: BridgeEvent): void;
  /**
   * Reserved plugin ids the host answers itself ($console, $host): the result, or a throw. `signal`
   * fires when the page cancels the call or goes away.
   */
  builtins?: Record<string, (req: BridgeRequest, window: number, signal: AbortSignal) => unknown>;
  /** Windows by last focus, most recent first (SH-6). For EmitTarget "focused". */
  focusOrder?(): number[];
  registerFile(path: string, mime: string, options?: RegisterFileOptions): FileRef;
  servesFile?(url: string): boolean;
  /** Stops serving a FileRef ($bridge.release). False when the URL is not one of this session's. */
  releaseFile?(url: string): boolean;
  shell?(op: string, args?: Record<string, unknown>): Promise<unknown>;
  onNativeEvent?(type: string, listener: (event: NativeEvent) => void): () => void;
  deepLinkSchemes?: readonly string[];
  localServices?: readonly string[];
  fileTypes?: readonly FileType[];
  shortcuts?: readonly ListedShortcut[];
  /** security.shell.externalSchemes from shell.json (L0). */
  externalSchemes?: readonly string[];
  /** desktop.serverOrigins from shell.json. */
  serverOrigins?: readonly string[];
  openLinks?(args: readonly string[], cwd?: string): void;
  openPage?(path: string | null): void;
  openedUrls?(): Promise<string[]>;
  quit?(code: number): void;
  /** Quit and close sequence (lifecycle.ts). Without it, quit() ends the app at once and nothing can veto. */
  lifecycle?: Lifecycle;
}

export interface Dispatcher {
  /** Every plugin's setup finished (or ran out of time): what the window should look like, or exit. */
  launched: Promise<Launch>;
  /** Handles one request body (JSON text) from a window's page and returns the response. Never throws. */
  handle(body: string, window?: number): Promise<BridgeResponse>;
  /**
   * A window's page (re)loaded or the window is gone: its document ends, its subscriptions are
   * gone, and event sources nobody listens to any more stop. Without a window: every page.
   */
  reset(window?: number): void;
  /** Sends an event to a window's current document whether or not it listens (host built-ins). */
  emitTo(window: number, plugin: string, event: string, data?: unknown): void;
  /** Table sizes for the document churn check (K13, dev $host.info). */
  stats(): DispatcherStats;
}

export interface DispatcherStats {
  documents: number;
  /** Ended document ids remembered, all windows. */
  ended: number;
  /** $listen counts, all windows and events. */
  subscriptions: number;
  /** Event sources running. */
  sources: number;
  /** Calls not answered yet. */
  running: number;
  /** Resources owned by live documents (ctx.document.own). */
  resources: number;
  /** ctx.onDocumentEnd listeners. */
  documentListeners: number;
}

export interface DispatcherOptions {
  setupTimeoutMs?: number;
  gateTimeoutMs?: number;
  setupWaitMs?: number;
  /** The app's resolved capabilities from boot.json (PL-11). Absent: everything is allowed. */
  acl?: ResolvedAcl | null;
  /**
   * boot.json `plugins` (L2 declaration gate): a method or event a plugin does not declare for this
   * platform is NOT_FOUND before the ACL and the plugin, whatever its module implements. Absent: no gate (tests).
   */
  declarations?: Record<string, unknown>;
  /** boot.json `windowed`: methods the background page is refused, since they show something. */
  windowed?: Record<string, readonly string[]>;
}

/** ctx.appDataDir and ctx.appLocalDataDir, each made at its first read. */
function dataDirs(services: HostServices): Pick<DesktopContext, "appDataDir" | "appLocalDataDir"> {
  const made = new Set<string>();
  const ensured = (dir: string) => {
    if (!made.has(dir)) mkdirSync(dir, { recursive: true });
    made.add(dir);
    return dir;
  };
  return {
    get appDataDir() {
      return ensured(services.appDataDir);
    },
    get appLocalDataDir() {
      return ensured(services.appLocalDataDir ?? services.appDataDir);
    },
  };
}

function launchPhase(services: HostServices, quit: (code: number) => void) {
  const launch: Launch = { window: {} };
  let launching = true;
  const context = (plugin: DesktopPlugin): DesktopContext["launch"] => ({
    setWindow: (bounds) => {
      if (launching) Object.assign(launch.window, bounds);
      else console.warn(`[akan-native] ${plugin.id}: ctx.launch.setWindow after the window was created is ignored`);
    },
    exit: (code = 0) => {
      if (launching) launch.exit ??= code;
      else {
        console.warn(`[akan-native] ${plugin.id}: ctx.launch.exit after the window was created quits the app`);
        quit(code);
      }
    },
    openedUrls: async () => (launching ? ((await services.openedUrls?.()) ?? []) : []),
  });
  const end = (): Launch => {
    launching = false;
    return { window: { ...launch.window }, ...(launch.exit === undefined ? {} : { exit: launch.exit }) };
  };
  return { context, end, exits: () => launch.exit !== undefined };
}

type LaunchPhase = ReturnType<typeof launchPhase>;

function pluginContexts(
  services: HostServices,
  phase: LaunchPhase,
  quit: (code: number) => void,
  { documentListeners }: PageTables,
  deliver: PageEvents["deliver"],
): (plugin: DesktopPlugin) => DesktopContext {
  const dirs = dataDirs(services);
  const commands = services.commands ?? createCommands({ binDir: services.binDir ?? null });
  const contexts = new Map<string, DesktopContext>();
  return (plugin: DesktopPlugin): DesktopContext => {
    let ctx = contexts.get(plugin.id);
    if (!ctx) {
      ctx = {
        app: services.app,
        replacedBy: () => services.replacedBy?.() ?? null,
        dev: services.dev === true,
        devServer: services.devServer ?? null,
        get appDataDir() {
          return dirs.appDataDir;
        },
        get appLocalDataDir() {
          return dirs.appLocalDataDir;
        },
        appGroupDir: services.appGroupDir ?? null,
        binDir: services.binDir ?? null,
        userPath: commands.userPath,
        resolveCommand: commands.resolveCommand,
        spawn: commands.spawn,
        server: services.server ?? null,
        emit: (event, data, target) => deliver(plugin.id, event, data, target),
        registerFile: (path, mime, options) => services.registerFile(path, mime, options),
        servesFile: (url) => services.servesFile?.(url) ?? false,
        shell: (op, args) =>
          services.shell
            ? services.shell(op, args)
            : Promise.reject(new AkanNativeError("UNSUPPORTED", "no native shell")),
        onNativeEvent: (type, listener) => services.onNativeEvent?.(type, listener) ?? (() => {}),
        deepLinkSchemes: services.deepLinkSchemes ?? [],
        localServices: services.localServices ?? [],
        fileTypes: services.fileTypes ?? [],
        shortcuts: services.shortcuts ?? [],
        externalSchemes: externalSchemes(services.externalSchemes ?? []),
        serverOrigins: services.serverOrigins ?? [],
        openLinks: (args, cwd) => services.openLinks?.(args, cwd),
        openPage: (path) => services.openPage?.(path),
        quit: (code = 0) => quit(code),
        onQuit: (fn) => services.lifecycle?.onQuit(fn) ?? (() => {}),
        onDocumentEnd: (fn) => {
          const entry = { fn };
          documentListeners.add(entry);
          return () => void documentListeners.delete(entry);
        },
        onBeforeQuit: (fn) => services.lifecycle?.onBeforeQuit(fn) ?? (() => {}),
        onCloseRequested: (fn) => services.lifecycle?.onCloseRequested(fn) ?? (() => {}),
        closeWindow: (window) =>
          services.lifecycle ? void services.lifecycle.closeWindow(window) : services.quit?.(0),
        launch: phase.context(plugin),
      };
      contexts.set(plugin.id, ctx);
    }
    return ctx;
  };
}

/** A method call's context: window ops and closeWindow() default to the calling window. */
function callContext(
  base: DesktopContext,
  documents: PageTables["documents"],
  window: number,
  scope: CallScope | undefined,
  signal: AbortSignal,
): DesktopContext {
  return Object.create(base, {
    window: { value: window, enumerable: true },
    scope: { value: scope, enumerable: true },
    signal: { value: signal, enumerable: true },
    document: { value: documents.get(window)?.scope, enumerable: true },
    shell: {
      value: (op: string, args: Record<string, unknown> = {}) =>
        base.shell(op, { ...args, window: args.window ?? window }),
    },
    closeWindow: { value: (target?: number) => base.closeWindow(target ?? window) },
  }) as DesktopContext;
}

function startSetups(
  plugins: DesktopPlugin[],
  context: (plugin: DesktopPlugin) => DesktopContext,
  phase: LaunchPhase,
  options: DispatcherOptions,
): { settingUp: Map<string, Promise<unknown>>; launched: Promise<Launch> } {
  const timeout = options.setupTimeoutMs ?? SETUP_TIMEOUT_MS;
  const gateTimeout = options.gateTimeoutMs ?? GATE_TIMEOUT_MS;
  /** Setups still running (plugin lifecycle rule: calls and $listen wait for them). */
  const settingUp = new Map<string, Promise<unknown>>();
  const setUp = async (plugin: DesktopPlugin, limit = timeout) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const done = Promise.resolve(plugin.setup?.(context(plugin)));
      settingUp.set(plugin.id, done);
      const forget = () => void settingUp.delete(plugin.id);
      done.then(forget, forget);
      const late = new Promise<"late">((resolve) => (timer = setTimeout(() => resolve("late"), limit)));
      if ((await Promise.race([done, late])) === "late")
        console.warn(`[akan-native] ${plugin.id} setup took over ${limit} ms; creating the window anyway`);
    } catch (error) {
      console.error(`[akan-native] ${plugin.id} setup failed`, error);
    } finally {
      clearTimeout(timer);
    }
  };
  // Gate plugins first, in order; a launch that exits there sets up nothing else.
  const setups = (async () => {
    for (const plugin of plugins.filter((p) => p.launchPhase === "gate")) {
      await setUp(plugin, gateTimeout);
      if (phase.exits()) return;
    }
    await Promise.all(plugins.filter((p) => p.launchPhase !== "gate").map((plugin) => setUp(plugin)));
  })();
  return { settingUp, launched: setups.then(phase.end) };
}

interface CallRoute {
  byId: Map<string, DesktopPlugin>;
  services: HostServices;
  options: DispatcherOptions;
  settingUp: Map<string, Promise<unknown>>;
  subscribe: PageEvents["subscribe"];
  callContext(plugin: DesktopPlugin, window: number, scope: CallScope | undefined, signal: AbortSignal): DesktopContext;
}

async function runCall(
  route: CallRoute,
  req: BridgeRequest,
  window: number,
  signal: AbortSignal,
): Promise<BridgeResponse> {
  const { services, options } = route;
  const builtin = own(services.builtins, req.plugin);
  if (builtin) {
    try {
      return okResponse(req.id, await builtin(req, window, signal));
    } catch (error) {
      const e = AkanNativeError.from(error);
      return errorResponse(req.id, e.code, e.message, e);
    }
  }
  const plugin = route.byId.get(req.plugin);
  if (!plugin) return errorResponse(req.id, "NOT_FOUND", `plugin ${req.plugin} is not registered`);
  const event = req.method === LISTEN || req.method === UNLISTEN ? String((req.args as ListenArgs).event) : null;
  if (options.declarations && !declares(options.declarations[plugin.id], req.method, event)) {
    return errorResponse(
      req.id,
      "NOT_FOUND",
      event === null
        ? `method ${req.plugin}.${req.method} is not declared`
        : `event ${req.plugin}.${event} is not declared`,
    );
  }
  // A setup that outlasted the launch (Tauri #16135): its plugin's calls wait for it, a while.
  const starting = route.settingUp.get(plugin.id);
  if (starting) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = await Promise.race([
      starting.then(
        () => false,
        () => false,
      ),
      new Promise<boolean>(
        (resolve) => (timer = setTimeout(() => resolve(true), options.setupWaitMs ?? SETUP_WAIT_MS)),
      ),
    ]);
    clearTimeout(timer);
    if (late)
      return errorResponse(req.id, "INTERNAL", `${plugin.id} is still starting; try again`, { retryable: true });
  }
  // PL-11 / plugins.md C7: the app's capabilities, checked before anything runs. $unlisten
  // only undoes a subscription, so it is always let through.
  let scope: CallScope | undefined;
  if (req.method !== UNLISTEN) {
    const event = (req.args as ListenArgs | undefined)?.event;
    const item = req.method === LISTEN ? listenItem(String(event)) : req.method;
    const access = aclCheck(options.acl, plugin.id, item, window);
    if (!access.allowed) {
      const what = req.method === LISTEN ? `${event} events` : `${req.method}()`;
      const setting = own(OPENED_BY, `${plugin.id}.${item}`);
      const opened = setting ? `: ${setting}: true in akan.config.ts allows it` : "";
      return errorResponse(
        req.id,
        "NOT_ALLOWED",
        `${req.plugin}.${what} is not allowed by the app's capabilities${opened}`,
      );
    }
    scope = access.scope;
  }
  try {
    if (req.method === LISTEN || req.method === UNLISTEN) return route.subscribe(plugin, req, window);
    if (options.windowed?.[plugin.id]?.includes(req.method) && (await isBackgroundPage(window)))
      return errorResponse(req.id, "UNSUPPORTED", `${req.plugin}.${req.method} needs a window on the screen`);
    const method = own(plugin.methods as Record<string, (args: unknown, ctx: DesktopContext) => unknown>, req.method);
    if (!method) return errorResponse(req.id, "NOT_FOUND", `method ${req.plugin}.${req.method} is not registered`);
    return okResponse(req.id, await method(req.args, route.callContext(plugin, window, scope, signal)));
  } catch (error) {
    const e = AkanNativeError.from(error);
    if (e.code === "INTERNAL" && !signal.aborted)
      console.error(`[akan-native] ${req.plugin}.${req.method} failed`, error);
    return errorResponse(req.id, e.code, e.message, e);
  }
}

async function handleRequest(
  route: CallRoute,
  pages: PageDocuments,
  body: string,
  window: number,
): Promise<BridgeResponse> {
  let req: BridgeRequest;
  try {
    req = JSON.parse(body);
  } catch {
    return errorResponse(0, "INVALID_ARGS", "request is not JSON");
  }
  const invalid = validateRequest(req);
  if (invalid) return errorResponse(typeof req?.id === "number" ? req.id : 0, "INVALID_ARGS", invalid);
  const doc = pages.enter(window, req.doc);
  if (doc === "ended") return errorResponse(req.id, "INTERNAL", "the page that made this call is gone");
  // Its answer would take a number the page runtime never sees (a gap), and its id would be
  // spent for the runtime's own request with that id.
  if (doc === "no-doc") return errorResponse(req.id, "INVALID_ARGS", "request has no document id");
  // A repeat is answered under another id: the page's call for this id waits for the first answer.
  if (doc.id && !doc.ids.accept(req.id))
    return errorResponse(-1, "INVALID_ARGS", `request ${req.id} was already received`);
  if (req.plugin === BRIDGE_PLUGIN) return pages.answer(window, doc, bridgeOp(route.services, req, doc));
  const early = doc.cancelledEarly.get(req.id);
  if (early) {
    doc.cancelledEarly.delete(req.id);
    return pages.answer(window, doc, cancelled(req.id, early));
  }
  const controller = new AbortController();
  const response = await new Promise<BridgeResponse>((resolve) => {
    let done = false;
    const finish = (r: BridgeResponse) => {
      if (done) return;
      done = true;
      resolve(r);
    };
    doc.running.set(req.id, { name: `${req.plugin}.${req.method}`, controller, finish });
    runCall(route, req, window, controller.signal).then(finish, (error: unknown) =>
      finish(errorResponse(req.id, "INTERNAL", String(error))),
    );
  });
  doc.running.delete(req.id);
  return pages.answer(window, doc, response);
}

function dispatcherStats({ documents, ended, documentListeners, sources }: PageTables): DispatcherStats {
  let subscriptions = 0;
  for (const source of sources.values()) for (const count of source.windows.values()) subscriptions += count;
  let running = 0;
  let resources = 0;
  for (const doc of documents.values()) {
    running += doc.running.size;
    resources += doc.resources.length;
  }
  let endedIds = 0;
  for (const list of ended.values()) endedIds += list.length;
  return {
    documents: documents.size,
    ended: endedIds,
    subscriptions,
    sources: sources.size,
    running,
    resources,
    documentListeners: documentListeners.size,
  };
}

export function createDispatcher(
  plugins: DesktopPlugin[],
  services: HostServices,
  options: DispatcherOptions = {},
): Dispatcher {
  const quit = (code: number) => (services.lifecycle ? void services.lifecycle.quit(code) : services.quit?.(code));
  const phase = launchPhase(services, quit);
  const tables = pageTables();
  const context = pluginContexts(services, phase, quit, tables, (plugin, event, data, target) =>
    events.deliver(plugin, event, data, target),
  );
  const pages = pageDocuments(tables, plugins, services, options, context);
  const events = pageEvents(tables, services, context, pages.emitTo);
  const { settingUp, launched } = startSetups(plugins, context, phase, options);
  const route: CallRoute = {
    byId: new Map(plugins.map((p) => [p.id, p])),
    services,
    options,
    settingUp,
    subscribe: events.subscribe,
    callContext: (plugin, window, scope, signal) =>
      callContext(context(plugin), tables.documents, window, scope, signal),
  };
  return {
    launched,
    handle: (body, window = 1) => handleRequest(route, pages, body, window),
    reset(window) {
      if (window !== undefined) return pages.endDocument(window);
      for (const w of [...tables.documents.keys()]) pages.endDocument(w);
      for (const key of [...tables.sources.keys()]) stopSource(tables.sources, key);
    },
    emitTo: pages.emitTo,
    stats: () => dispatcherStats(tables),
  };
}
