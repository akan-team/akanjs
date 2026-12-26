// Desktop: the app's background part keeps one connection to the server (connection.ts) and shows what arrives through the
// system's notifications, with no window open too. Nothing arrives while the app is not running: the server keeps the
// last messages for an hour, and they come when it starts again.
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { RetainedEvents } from "../../../packages/core/src/kernel.ts";
import {
  createNotificationPermission,
  type NativeRequest,
  notifiesAtStart,
  permissionStatus,
} from "../../../packages/desktop/src/notifications.ts";
import {
  defineDesktopPlugin,
  type DesktopContext,
  type EmitTarget,
  type NativeEvent,
} from "../../../packages/desktop/src/plugin.ts";
import { isAppServer } from "./appServer.ts";
import type { PushAddress } from "./connection.ts";
import { PushDevice, type PushDeviceOptions } from "./device.ts";
import type { PushAction, PushEvents, PushNativeApi } from "./index.ts";
import { actionOf, isPush } from "./message.ts";
import { isLocalServer } from "./registration.ts";
import { PushScreen } from "./screen.ts";

function addressOf(args: unknown, ctx: DesktopContext): PushAddress {
  const { url, userId } = (args ?? {}) as { url?: unknown; userId?: unknown };
  if (typeof userId !== "string" || !userId)
    throw new AkanNativeError("INVALID_ARGS", "userId must be a non-empty string");
  const server = typeof url === "string" && URL.canParse(url) ? new URL(url) : null;
  if (!server || !["ws:", "wss:"].includes(server.protocol) || server.username || server.password)
    throw new AkanNativeError("INVALID_ARGS", "url must be the server's WebSocket address (wss://…)");
  if (server.protocol === "ws:" && !ctx.dev && !isLocalServer(server.href))
    throw new AkanNativeError("INVALID_ARGS", "push needs a server on https: its key would cross the network readable");
  if (!isAppServer(server.href, ctx))
    throw new AkanNativeError(
      "NOT_ALLOWED",
      `${server.host} is not a server of this app: native.allowedServerOrigins in akan.config.ts lists those beside the one a build calls`,
    );
  return { url: server.href, userId };
}

const source =
  <T>(listeners: Set<(data: T) => unknown>) =>
  (emit: (data: T, target?: EmitTarget) => number[] | void) => {
    const listener = (data: T) => emit(data);
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

export function createDesktopPush(options: PushDeviceOptions = {}) {
  const permission = createNotificationPermission("push");
  const taps = new RetainedEvents<PushAction>();
  const screen = new PushScreen();
  const device = new PushDevice(screen, options);
  let listens = 0;

  const onNotification = ({ event, notification }: NativeEvent) => {
    const request = notification as NativeRequest | undefined;
    if (event === "action" && request?.ours && isPush(request)) taps.emit(actionOf(request), true);
  };

  return defineDesktopPlugin<PushNativeApi, PushEvents>({
    id: "push",
    setup(ctx) {
      ctx.onNativeEvent("notification", onNotification);
      ctx.onNativeEvent("window", (event) => screen.onWindow(event));
      ctx.onQuit(async () => await device.quit());
      if (notifiesAtStart(ctx, options.platform))
        ctx.onNativeEvent("init", () => void permissionStatus(ctx).catch(() => undefined));
      if (device.knowsServer(ctx)) ctx.onNativeEvent("init", () => void device.reconnect(ctx));
    },
    onDocumentEnd: ({ window }) => screen.forgetWindow(window),
    methods: {
      checkPermission: async (_args, ctx) => ({ display: await permission.check(ctx) }),
      requestPermission: async (_args, ctx) => ({ display: await permission.request(ctx) }),
      register: async (_args, ctx) => await device.register(ctx),
      unregister: async (_args, ctx) => await device.unregister(ctx),
      setForegroundPresentation(args, ctx) {
        screen.setPresentation(ctx.window ?? 1, args ?? {});
      },
      connect: async (args, ctx) => await device.connect(ctx, addressOf(args, ctx)),
    },
    events: {
      token: (emit) => device.listenToken((token) => emit(token)),
      received: source(screen.received),
      revoked: source(device.revoked),
      action(emit) {
        const key = String(++listens);
        taps.listen(key, (action) => (emit(action, "focused")?.length ?? 1) > 0);
        return () => taps.unlisten(key);
      },
    },
  });
}

export default createDesktopPush();
