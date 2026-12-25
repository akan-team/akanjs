// Desktop: TAO window operations through the native shell channel (native/desktop akan_native_shell).
// Every op acts on `args.window`, or on the window whose page called (SH-6 multi-window).
import { statSync } from "node:fs";
import { basename } from "node:path";
import { errorMessage } from "../../../packages/core/src/errors.ts";
import { AkanNativeError, mimeFor } from "../../../packages/core/src/index.ts";
import { createPageVeto, defineDesktopPlugin, type DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import type { Display } from "../../screen/src/index.ts";
import type {
  DragDropEvent,
  PlaceOnDisplayOptions,
  WindowApi,
  WindowEvents,
  WindowInfo,
  WindowLevel,
  WindowState,
} from "./index.ts";

// The pages' onCloseRequested handlers (plugins.md D4); each window's page is asked for its own window.
const closeVeto = createPageVeto();

function finite(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new AkanNativeError("INVALID_ARGS", `${name} must be a number`);
  return value;
}

function bool(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") throw new AkanNativeError("INVALID_ARGS", `${name} must be a boolean`);
  return value;
}

/** `{ window }` when the call names a target window, else {} (the calling window). */
function target(args: unknown): { window?: number } {
  const window = (args as { window?: unknown } | undefined)?.window;
  if (window === undefined) return {};
  if (typeof window !== "number" || !Number.isInteger(window) || window < 1)
    throw new AkanNativeError("INVALID_ARGS", "window must be a window id");
  return { window };
}

/** Regular files among the dropped paths, served at /__akan_native/file/<id>; folders and unreadable paths are left out. */
export function droppedFiles(
  ctx: Pick<DesktopContext, "registerFile">,
  paths: string[],
): NonNullable<DragDropEvent["files"]> {
  const files: NonNullable<DragDropEvent["files"]> = [];
  for (const path of paths) {
    try {
      if (!statSync(path).isFile()) continue;
    } catch {
      continue;
    }
    const name = basename(path);
    files.push({ ...ctx.registerFile(path, mimeFor(name)), path, name });
  }
  return files;
}

/** The shell says "no window 7" for a window that is gone. */
function shell(ctx: DesktopContext, op: string, args: unknown, extra: Record<string, unknown> = {}): Promise<unknown> {
  return ctx.shell(`window.${op}`, { ...extra, ...target(args) }).catch((error) => {
    const message = errorMessage(error);
    throw /^no window/.test(message) ? new AkanNativeError("NOT_FOUND", message) : error;
  });
}

export function displayOf(displays: Display[], args: PlaceOnDisplayOptions | undefined): Display {
  const { display, index } = args ?? {};
  if ((display === undefined) === (index === undefined))
    throw new AkanNativeError("INVALID_ARGS", "name the display by one of display (its id) or index");
  const found =
    display !== undefined
      ? displays.find((d) => d.id === finite(display, "display"))
      : Number.isInteger(index)
        ? displays[index as number]
        : undefined;
  if (!found)
    throw new AkanNativeError(
      "NOT_FOUND",
      `no display ${display !== undefined ? `with id ${display}` : `at index ${index}`}`,
    );
  return found;
}

//? The shell finds the display again by its centre, so ids need not agree between screen.displays and tao.
export function placement(display: Display, args: PlaceOnDisplayOptions | undefined): Record<string, unknown> {
  const at = { atX: display.bounds.x + display.bounds.width / 2, atY: display.bounds.y + display.bounds.height / 2 };
  if (args?.fullscreen !== undefined && bool(args.fullscreen, "fullscreen")) {
    if (args.bounds) throw new AkanNativeError("INVALID_ARGS", "bounds and fullscreen do not go together");
    return { ...at, fullscreen: true };
  }
  const unit = args?.unit ?? "logical";
  if (unit !== "logical" && unit !== "physical")
    throw new AkanNativeError("INVALID_ARGS", `unit must be "logical" or "physical"`);
  const b = args?.bounds;
  const scale = !b || unit === "logical" ? display.scale : 1;
  const rect = b
    ? {
        x: finite(b.x, "bounds.x"),
        y: finite(b.y, "bounds.y"),
        width: finite(b.width, "bounds.width"),
        height: finite(b.height, "bounds.height"),
      }
    : { x: 0, y: 0, width: display.bounds.width, height: display.bounds.height };
  if (rect.width <= 0 || rect.height <= 0)
    throw new AkanNativeError("INVALID_ARGS", "bounds need a positive width and height");
  return { ...at, x: rect.x * scale, y: rect.y * scale, width: rect.width * scale, height: rect.height * scale };
}

const op = (name: string) => (args: unknown, ctx: DesktopContext) => shell(ctx, name, args) as Promise<WindowState>;

const CREATE_FLAGS = [
  "frameless",
  "transparent",
  "shadow",
  "alwaysOnTop",
  "skipTaskbar",
  "visible",
  "focusable",
  "activates",
  "contentProtection",
  "visibleOnAllWorkspaces",
  "visibleOnFullScreen",
  "auxiliary",
] as const;

const LEVELS: readonly WindowLevel[] = ["normal", "floating", "status", "screenSaver"];

function level(value: unknown): WindowLevel {
  if (!LEVELS.includes(value as WindowLevel))
    throw new AkanNativeError("INVALID_ARGS", `level must be one of ${LEVELS.join(", ")}`);
  return value as WindowLevel;
}

//? A dev server answers a page only with the first page's query (`?csr=true…`), which an app's own path leaves out.
export function devPath(path: string, devServer: DesktopContext["devServer"]): string {
  if (!devServer) return path;
  const start = new URL(devServer.startPath, "http://dev.invalid");
  const url = new URL(path, "http://dev.invalid");
  for (const [key, value] of start.searchParams) if (!url.searchParams.has(key)) url.searchParams.set(key, value);
  return `${url.pathname}${url.search}${url.hash}`;
}

function createOptions(args: unknown): Record<string, unknown> {
  const a = (args ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (a.path !== undefined) {
    if (typeof a.path !== "string" || !a.path.startsWith("/") || a.path.startsWith("//")) {
      throw new AkanNativeError("INVALID_ARGS", "path must be an app path like /settings");
    }
    out.path = a.path;
  }
  if (a.title !== undefined) {
    if (typeof a.title !== "string") throw new AkanNativeError("INVALID_ARGS", "title must be a string");
    out.title = a.title;
  }
  for (const flag of CREATE_FLAGS) if (a[flag] !== undefined) out[flag] = bool(a[flag], flag);
  if (a.level !== undefined) out.level = level(a.level);
  for (const [x, y] of [
    ["width", "height"],
    ["minWidth", "minHeight"],
    ["x", "y"],
  ] as const) {
    if (a[x] === undefined && a[y] === undefined) continue;
    out[x] = finite(a[x], x);
    out[y] = finite(a[y], y);
    if (x !== "x" && ((out[x] as number) < 1 || (out[y] as number) < 1))
      throw new AkanNativeError("INVALID_ARGS", `${x} and ${y} must be positive`);
  }
  return out;
}

export default defineDesktopPlugin<WindowApi, WindowEvents>({
  id: "window",
  setup(ctx) {
    ctx.onCloseRequested(({ window }) => closeVeto.ask({}, { window }));
  },
  methods: {
    getState: op("getState"),
    setTitle: (args, ctx) => {
      if (typeof args?.title !== "string") throw new AkanNativeError("INVALID_ARGS", "title must be a string");
      return shell(ctx, "setTitle", args, { title: args.title }) as Promise<WindowState>;
    },
    setSize: (args, ctx) => {
      const width = finite(args?.width, "width");
      const height = finite(args?.height, "height");
      if (width < 1 || height < 1) throw new AkanNativeError("INVALID_ARGS", "width and height must be positive");
      return shell(ctx, "setSize", args, { width, height }) as Promise<WindowState>;
    },
    setPosition: (args, ctx) =>
      shell(ctx, "setPosition", args, { x: finite(args?.x, "x"), y: finite(args?.y, "y") }) as Promise<WindowState>,
    center: op("center"),
    minimize: op("minimize"),
    maximize: op("maximize"),
    unmaximize: op("unmaximize"),
    restore: op("restore"),
    setFullscreen: (args, ctx) =>
      shell(ctx, "setFullscreen", args, { value: bool(args?.value, "value") }) as Promise<WindowState>,
    setAlwaysOnTop: (args, ctx) =>
      shell(ctx, "setAlwaysOnTop", args, { value: bool(args?.value, "value") }) as Promise<WindowState>,
    setLevel: (args, ctx) => shell(ctx, "setLevel", args, { level: level(args?.level) }) as Promise<WindowState>,
    setContentProtection: (args, ctx) =>
      shell(ctx, "setContentProtection", args, { value: bool(args?.value, "value") }) as Promise<WindowState>,
    setDecorations: (args, ctx) =>
      shell(ctx, "setDecorations", args, { value: bool(args?.value, "value") }) as Promise<WindowState>,
    setCursorVisible: (args, ctx) =>
      shell(ctx, "setCursorVisible", args, { value: bool(args?.value, "value") }) as Promise<WindowState>,
    setIgnoreCursorEvents: (args, ctx) =>
      shell(ctx, "setIgnoreCursorEvents", args, { value: bool(args?.value, "value") }) as Promise<WindowState>,
    setVisibleOnAllWorkspaces: (args, ctx) =>
      shell(ctx, "setVisibleOnAllWorkspaces", args, { value: bool(args?.value, "value") }) as Promise<WindowState>,
    setMinSize: (args, ctx) => {
      if (args?.width === undefined && args?.height === undefined)
        return shell(ctx, "setMinSize", args) as Promise<WindowState>;
      const size = { width: finite(args?.width, "width"), height: finite(args?.height, "height") };
      if (size.width < 1 || size.height < 1)
        throw new AkanNativeError("INVALID_ARGS", "width and height must be positive");
      return shell(ctx, "setMinSize", args, size) as Promise<WindowState>;
    },
    placeOnDisplay: async (args, ctx) => {
      const display = displayOf((await ctx.shell("screen.displays")) as Display[], args);
      return shell(ctx, "placeOnDisplay", args, placement(display, args)) as Promise<WindowState>;
    },
    show: op("show"),
    hide: op("hide"),
    focus: op("focus"),
    startDragging: async (args, ctx) => {
      await shell(ctx, "startDragging", args);
    },
    toggleMaximize: async (args, ctx) => {
      const state = (await shell(ctx, "getState", args)) as WindowState;
      return shell(ctx, state.maximized ? "unmaximize" : "maximize", args) as Promise<WindowState>;
    },
    close: async (args, ctx) => {
      const named = target(args).window;
      if (named !== undefined) await shell(ctx, "getState", args); // NOT_FOUND for a window that is gone
      const window = named ?? ctx.window ?? 1;
      // After this call is answered: destroyed, or the app quits / hides it if it is the last window.
      setTimeout(() => ctx.closeWindow(window), 50);
    },
    create: (args, ctx) => {
      const options = createOptions(args);
      if (typeof options.path === "string") options.path = devPath(options.path, ctx.devServer);
      return ctx.shell("window.create", options) as Promise<WindowInfo>;
    },
    list: (_args, ctx) => ctx.shell("window.list") as Promise<WindowInfo[]>,
    answerCloseRequested: (args, ctx) => closeVeto.answer(args, ctx.window),
  },
  events: {
    // Window events go to that window's page only.
    resize: (emit, ctx) =>
      ctx.onNativeEvent("window", (e) => {
        if (e.event === "resized")
          emit({ width: e.width as number, height: e.height as number }, { window: (e.window as number) ?? 1 });
      }),
    move: (emit, ctx) =>
      ctx.onNativeEvent("window", (e) => {
        if (e.event === "moved") emit({ x: e.x as number, y: e.y as number }, { window: (e.window as number) ?? 1 });
      }),
    focus: (emit, ctx) =>
      ctx.onNativeEvent("window", (e) => {
        if (e.event === "focused") emit({ focused: e.value === true }, { window: (e.window as number) ?? 1 });
      }),
    closeRequested: (emit, ctx) => closeVeto.source(emit, ctx),
    // Every page that listens hears about windows coming and going.
    created: (emit, ctx) =>
      ctx.onNativeEvent("window", (e) => {
        if (e.event === "created") emit({ id: e.window as number });
      }),
    destroyed: (emit, ctx) =>
      ctx.onNativeEvent("window", (e) => {
        if (e.event === "destroyed") emit({ id: e.window as number });
      }),
    // D9: the shell reports file drags per window (lib.rs drag_drop_event); drops become FileRefs.
    dragDrop: (emit, ctx) =>
      ctx.onNativeEvent("dragDrop", (e) => {
        const data: DragDropEvent = { type: e.event as DragDropEvent["type"] };
        if (Array.isArray(e.paths)) data.paths = e.paths as string[];
        if (typeof e.x === "number" && typeof e.y === "number") data.position = { x: e.x, y: e.y };
        if (data.type === "drop") data.files = droppedFiles(ctx, data.paths ?? []);
        emit(data, { window: (e.window as number) ?? 1 });
      }),
  },
});
