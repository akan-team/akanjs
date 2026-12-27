// Desktop: the native shell's notify.* ops, the same on every desktop OS:
// - macOS: UNUserNotificationCenter as the app itself (native/desktop/src/notify.rs; plugins.md
//   Q-P6 (b1): the framework through the objc2 runtime, no binding crate). Same request layout and
//   behaviour as the iOS plugin: the id is the request identifier, userInfo carries a marker, the
//   target time, the repeat and the data as JSON text.
// - Windows: toast notifications of the app's AppUserModelID (win/notify.rs); Linux: the desktop's
//   notification server over D-Bus (linux/notify.rs). Neither schedules for the app, so the shell
//   keeps pending ones itself (notify_schedule.rs) while the app runs, and in the app data folder
//   (`store`), from which the next launch schedules them again. After the app quit, Windows shows
//   the copies it was given (win/notify_keep.rs) and starts the app for a click on any of its
//   notifications (win/toast_activator.rs). Linux delivers nothing then: a notification that came
//   due meanwhile shows at the next launch. Showing needs no permission on either; a Linux session
//   without a notification server is UNSUPPORTED.
// - Every op carries `app` (notifyTarget): the AppUserModelID, the display name and the COM class of a click on
//   Windows, the app_name on Linux; macOS ignores it.
// - macOS: the shell is the center's delegate from launch (Info.plist AkanNativeUserNotifications, set by this
//   plugin's manifest), so a click that starts the app still arrives; clicks before the page listens
//   are kept for the first listener (plugins.md C2). Banners also show while the app is frontmost.
// - macOS: replaces the AppleScript interim (banners attributed to Script Editor, no clicks, nothing
//   registered with the OS). Electrobun also uses UNUserNotificationCenter for bundled apps
//   (electrobun/package/src/native/macos/nativeWrapper.mm:8438-8470).
// - A picture goes to the shell as a file (desktopPictures.ts), a sound by its name: macOS and Linux play the app's own
//   file, and Windows takes one from a package alone, so there its usual sound plays.
import { existsSync } from "node:fs";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import {
  createNotificationPermission,
  type NativeRequest,
  noticePicturesDir,
  notificationData,
  notifiesAtStart,
  notifyShell,
  permissionState,
  permissionStatus,
} from "../../../packages/desktop/src/notifications.ts";
import { defineDesktopPlugin, type DesktopContext, type NativeEvent } from "../../../packages/desktop/src/plugin.ts";
import { DesktopPictures } from "./desktopPictures.ts";
import type {
  DeliveredNotification,
  LocalNotificationsApi,
  LocalNotificationsNativeEvents,
  NotificationData,
  NotificationEvent,
  NotificationPress,
  PendingNotification,
  Repeat,
} from "./index.ts";
import { checkIds, checkScheduled } from "./schedule.ts";

export { type NativeRequest, permissionState } from "../../../packages/desktop/src/notifications.ts";

/** Ours and with a 32-bit integer id (other requests of the app, e.g. push, are left alone). */
function mine(r: NativeRequest): r is NativeRequest & { id: string } {
  if (!r.ours || r.id === null || !/^-?\d+$/.test(r.id)) return false;
  const id = Number(r.id);
  return id >= -2147483648 && id <= 2147483647;
}

export function eventOf(r: NativeRequest & { id: string }): NotificationEvent {
  const event: NotificationEvent = { id: Number(r.id), title: r.title ?? "", body: r.body ?? "" };
  const data = notificationData(r) as NotificationData | undefined;
  if (data) event.data = data;
  return event;
}

const REPEATS = new Set(["minute", "hour", "day", "week"]);

export function pendingOf(r: NativeRequest & { id: string }): PendingNotification {
  const n: PendingNotification = { ...eventOf(r), at: r.next ?? r.at ?? 0 };
  if (r.every && REPEATS.has(r.every)) n.every = r.every as Repeat;
  return n;
}

function deliveredOf(r: NativeRequest & { id: string }): DeliveredNotification {
  const n: DeliveredNotification = eventOf(r);
  if (r.date !== null) n.at = r.date;
  return n;
}

/** Kept for the first `action` listener (plugins.md C2). */
const BUFFER = 16;

export function createDesktopNotifications(platform: NodeJS.Platform = process.platform) {
  const received = new Set<(e: NotificationEvent) => void>();
  const action = new Set<(e: NotificationPress) => void>();
  const pendingActions: NotificationPress[] = [];
  const pictures = new DesktopPictures();

  const permission = createNotificationPermission("local-notifications");
  const list = async (ctx: DesktopContext, op: "notify.pending" | "notify.delivered") =>
    ((await notifyShell(ctx, op)) as NativeRequest[]).filter(mine);
  const tidyPictures = async (ctx: DesktopContext) => {
    try {
      await pictures.tidy(ctx, async () =>
        [...(await list(ctx, "notify.pending")), ...(await list(ctx, "notify.delivered"))].map(({ id }) => Number(id)),
      );
    } catch (error) {
      console.warn("[akan-native] local-notifications: old pictures are left", error);
    }
  };

  const onNative = (e: NativeEvent) => {
    const r = e.notification as NativeRequest | undefined;
    if (!r || !mine(r)) return;
    const event = eventOf(r);
    if (e.event === "received") for (const listener of received) listener(event);
    else if (e.event === "action") {
      const press: NotificationPress = {
        ...event,
        actionId: typeof e.actionId === "string" ? e.actionId : "tap",
        ...(typeof e.text === "string" ? { text: e.text } : {}),
      };
      if (action.size === 0) {
        pendingActions.push(press);
        if (pendingActions.length > BUFFER) pendingActions.shift();
      } else for (const listener of action) listener(press);
    }
  };

  return defineDesktopPlugin<LocalNotificationsApi, LocalNotificationsNativeEvents>({
    id: "local-notifications",
    setup(ctx) {
      // From launch: a click that started the app arrives before any page listens.
      ctx.onNativeEvent("notification", onNative);
      if (existsSync(noticePicturesDir(ctx))) ctx.onNativeEvent("init", () => void tidyPictures(ctx));
      if (notifiesAtStart(ctx, platform)) {
        ctx.onNativeEvent(
          "init",
          () =>
            void notifyShell(ctx, "notify.restore").catch((error) =>
              console.error("[akan-native] local-notifications: cannot restore the pending notifications", error),
            ),
        );
      }
    },
    methods: {
      async schedule(args, ctx) {
        const items = checkScheduled(args);
        // Checked first so every platform answers the same way without the permission.
        if (permissionState(await permissionStatus(ctx)) !== "granted") {
          throw new AkanNativeError(
            "PERMISSION_DENIED",
            "notification permission is not granted (call requestPermission)",
          );
        }
        const files = new Map(
          items.flatMap(({ id, imageUrl }) => (imageUrl ? [[id, pictures.write(ctx, id, imageUrl)]] : [])),
        );
        try {
          await notifyShell(ctx, "notify.add", {
            items: items.map((n) => ({
              id: n.id,
              title: n.title,
              body: n.body,
              at: n.at,
              ...(n.every ? { every: n.every } : {}),
              ...(n.buttons ? { buttons: n.buttons } : {}),
              ...(n.group ? { group: n.group } : {}),
              ...(files.has(n.id) ? { image: files.get(n.id) } : {}),
              ...(n.sound ? { sound: n.sound } : {}),
              ...(n.data ? { data: JSON.stringify(n.data) } : {}),
            })),
          });
        } finally {
          pictures.handedOver([...files.values()]);
          if (files.size) await tidyPictures(ctx);
        }
        return { ids: items.map((n) => n.id) };
      },
      async cancel(args, ctx) {
        await notifyShell(ctx, "notify.removePending", { ids: checkIds(args, "cancel").map(String) });
        await tidyPictures(ctx);
      },
      getPending: async (_args, ctx) => ({
        notifications: (await list(ctx, "notify.pending")).map(pendingOf).sort((a, b) => a.at - b.at),
      }),
      getDelivered: async (_args, ctx) => ({ notifications: (await list(ctx, "notify.delivered")).map(deliveredOf) }),
      async removeDelivered(args, ctx) {
        await notifyShell(ctx, "notify.removeDelivered", { ids: checkIds(args, "removeDelivered").map(String) });
        await tidyPictures(ctx);
      },
      async removeAllDelivered(_args, ctx) {
        const ids = (await list(ctx, "notify.delivered")).map((r) => r.id);
        if (ids.length) await notifyShell(ctx, "notify.removeDelivered", { ids });
        await tidyPictures(ctx);
      },
      createChannel: () => {},
      checkPermission: async (_args, ctx) => ({ display: await permission.check(ctx) }),
      async requestPermission(args, ctx) {
        const provisional = (args as { provisional?: unknown } | undefined)?.provisional === true;
        return { display: await permission.request(ctx, { provisional }) };
      },
    },
    events: {
      received(emit) {
        received.add(emit);
        return () => received.delete(emit);
      },
      action(emit) {
        action.add(emit);
        for (const event of pendingActions.splice(0)) emit(event);
        return () => action.delete(emit);
      },
    },
  });
}

export default createDesktopNotifications();
