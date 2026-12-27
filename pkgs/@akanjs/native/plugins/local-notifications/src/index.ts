import { definePlugin, type ListenOptions, platform, type Plugin } from "../../../packages/core/src/index.ts";
import { usePluginEvent } from "../../../packages/react/src/index.ts";
import { NotificationCalls } from "./calls.ts";
import { checkIds, normalizeSchedule } from "./schedule.ts";
import { showsPictures, web, withAddresses } from "./web.ts";

/** C1 permission states. Android reports "prompt-with-rationale" after one refusal. */
export type PermissionState = "granted" | "denied" | "prompt" | "prompt-with-rationale";

export type Repeat = "minute" | "hour" | "day" | "week";

/** Android channel importance: "high" pops up (heads-up), "low" is silent, "min" is folded away. */
export type Importance = "min" | "low" | "default" | "high";

/** Any JSON object. It comes back unchanged in getPending, getDelivered and the events. */
export type NotificationData = Record<string, unknown>;

/** One text, or one for each language of the app: `{ en: "Snooze", ko: "나중에" }`, the first where the page's is missing. */
export type NotificationButtonTitle = string | Record<string, string>;

/** The buttons of a push (`push.register({ buttons })`) fit here too, one set of them. */
export interface NotificationButton {
  /** What the "action" event names. */
  id: string;
  title: NotificationButtonTitle;
  /** Asks for a text first. Linux has no field for one: there the button only opens the app. */
  input?: boolean;
  /** Of a push's button. A local notification's opens the app, which asks to unlock the phone. */
  locked?: boolean;
  /** Of a push's button. A local notification's always opens the app. */
  opens?: boolean;
}

export type NotificationButtons = readonly [NotificationButton, NotificationButton?, NotificationButton?];

/** A picture the app holds: its bytes, or a file by its address, such as one of `filePicker`, `camera` or `filesystem`. */
export type NotificationPicture = Blob | { url: string };

/**
 * What a notification has besides its texts, by the names a push has them under. `isSupported` answers for each whether
 * this system shows it; where it does not, the notification comes without.
 */
export type NotificationExtra = "buttons" | "group" | "image" | "sound";

export interface NotificationRequest {
  /** 32-bit integer, unique within the app. Scheduling an id again replaces the earlier one. */
  id: number;
  title: string;
  body?: string;
  /**
   * When to show it: an ISO 8601 date-time (local time without an offset) or epoch milliseconds.
   * Omitted or in the past: right away. With `every` it sets the time of the repeats and must be
   * less than one interval from now.
   */
  at?: string | number;
  /**
   * Repeat until cancelled. Without `at` the first one comes one interval from now (2 s earlier:
   * iOS calendar triggers work in whole seconds). day and week keep the local time of day across DST, and in the
   * time zone the device moves to.
   * Android without the exact-alarm permission delivers each one up to about 75% of the interval late.
   */
  every?: Repeat;
  /**
   * Android channel (createChannel); an unknown one is INVALID_ARGS there. Default: the plugin's
   * "default" channel ("Notifications", default importance), or the one of `sound`. Ignored elsewhere.
   */
  channelId?: string;
  /**
   * Up to three buttons. One opens the app and arrives as "action" with its id. Browsers show none, and Linux where the
   * desktop's notification server has none.
   */
  buttons?: NotificationButtons;
  /** Kept together with the others of this group, pushes too, on phones and macOS. */
  group?: string;
  /**
   * Read as `schedule` is called, and kept as a small copy: the notification shows it offline too. One for right now waits
   * for it, 20 seconds at most; one for later is scheduled at once and gets it when it is read. One that cannot be read
   * is left out, and the console says why. Of the browsers, Chrome and Edge show it.
   */
  image?: NotificationPicture;
  /**
   * A picture by its address, where there is no `image`: a path of the app, or an address that lets the page read it, as
   * `fetch` does (CORS).
   */
  imageUrl?: string;
  /**
   * One of the app's `native.sounds`, by its file's name without `.wav`; an app without it plays the usual sound. Android
   * has a channel for each, and `channelId` comes before it. Windows and browsers play their own sound.
   */
  sound?: string;
  /** Windows takes about 2 KB, or 500 bytes with buttons. More is INVALID_ARGS there. */
  data?: NotificationData;
}

export interface PendingNotification {
  id: number;
  title: string;
  body: string;
  /** Next delivery, epoch ms. */
  at: number;
  every?: Repeat;
  channelId?: string;
  data?: NotificationData;
}

export interface DeliveredNotification {
  id: number;
  title: string;
  body: string;
  /** When it was shown, epoch ms, where the host knows it. */
  at?: number;
  data?: NotificationData;
}

export interface NotificationEvent {
  id: number;
  title: string;
  body: string;
  data?: NotificationData;
}

/** `actionId`, `text` and `message` are where a push's "action" has them, so that one handler takes both. */
export interface NotificationAction extends NotificationEvent {
  /** "tap" for the notification itself, else the button's `id`. */
  actionId: string;
  /** What the person typed at a button with `input`. */
  text?: string;
  message: NotificationEvent & { data: NotificationData };
}

/** @internal What a host sends of a NotificationAction. */
export interface NotificationPress extends NotificationEvent {
  actionId: string;
  text?: string;
}

export interface ChannelOptions {
  id: string;
  /** Shown in the system settings. */
  name: string;
  description?: string;
  /** Default "default". Android keeps the user's choice: importance cannot change after creation. */
  importance?: Importance;
}

export interface LocalNotificationsApi {
  /** Requires the display permission (PERMISSION_DENIED otherwise); it never prompts by itself. */
  schedule(args: { notifications: NotificationRequest[] }): Promise<{ ids: number[] }>;
  /** Stops pending (future and repeating) notifications. Shown ones stay: see removeDelivered. */
  cancel(args: { ids: number[] }): Promise<void>;
  getPending(): Promise<{ notifications: PendingNotification[] }>;
  /** Notifications of this plugin still shown in the notification center / shade. */
  getDelivered(): Promise<{ notifications: DeliveredNotification[] }>;
  removeDelivered(args: { ids: number[] }): Promise<void>;
  /** Removes every shown notification of this plugin (push notifications are not touched). */
  removeAllDelivered(): Promise<void>;
  /** Android notification channel. Resolves without doing anything on other platforms. */
  createChannel(args: ChannelOptions): Promise<void>;
  checkPermission(): Promise<{ display: PermissionState }>;
  /**
   * Shows the system prompt when the state is "prompt" (web: call it from a click).
   * iOS `provisional: true` grants quiet delivery (Notification Center only, no banner or sound)
   * without a prompt; a later requestPermission() without it still shows the prompt. Ignored elsewhere.
   * Pending until the user answers. macOS asks once per bundle id, and a prompt still open when the app
   * quits counts as a refusal: only System Settings › Notifications turns it on afterwards.
   */
  requestPermission(args?: { provisional?: boolean }): Promise<{ display: PermissionState }>;
}

export interface LocalNotificationsEvents {
  /** A notification was shown while the app is in the foreground (web: while the page runs). */
  received: NotificationEvent;
  /**
   * The user tapped a notification or one of its buttons. A tap that launched or resumed the app before anything listened
   * is delivered to the first listener (plugins.md C2).
   */
  action: NotificationAction;
}

/** @internal */
export interface LocalNotificationsNativeEvents {
  received: NotificationEvent;
  action: NotificationPress;
}

export const METHODS = [
  "schedule",
  "cancel",
  "getPending",
  "getDelivered",
  "removeDelivered",
  "removeAllDelivered",
  "createChannel",
  "checkPermission",
  "requestPermission",
] as const;

const raw = definePlugin<LocalNotificationsApi, LocalNotificationsNativeEvents>("local-notifications", {
  methods: METHODS,
  events: ["received", "action"],
  web,
});

const calls = new NotificationCalls(raw);

//? An installed app from before the buttons, which takes this page as an update, names no action.
const actionOf = ({ actionId = "tap", ...press }: NotificationPress): NotificationAction => ({
  ...press,
  actionId,
  message: { id: press.id, title: press.title, body: press.body, data: press.data ?? {} },
});

const EVERYWHERE = ["ios", "android", "macos", "windows", "linux"];
const SHOWN_ON: Record<NotificationExtra, readonly string[]> = {
  buttons: EVERYWHERE,
  group: ["ios", "android", "macos"],
  image: EVERYWHERE,
  sound: ["ios", "android", "macos", "linux"],
};

const isExtra = (name: string): name is NotificationExtra => name in SHOWN_ON;

const isShown = (extra: NotificationExtra) =>
  platform === "web" ? extra === "image" && showsPictures() : SHOWN_ON[extra].includes(platform);

export interface LocalNotifications extends Omit<
  Plugin<LocalNotificationsApi, LocalNotificationsEvents>,
  "isSupported"
> {
  /** A method of the plugin, or what a notification has besides its texts. */
  isSupported(name: (keyof LocalNotificationsApi & string) | NotificationExtra): boolean;
}

/** Runs the check synchronously so a rejected argument never reaches the host. */
function checked<A, R>(check: (args: unknown) => A, call: (args: A) => Promise<R>): (args: unknown) => Promise<R> {
  return (args) => {
    let valid: A;
    try {
      valid = check(args);
    } catch (error) {
      return Promise.reject(error);
    }
    return call(valid);
  };
}

/**
 * Local notifications: scheduled on the device, no server. The page resolves dates before calling
 * the host (see schedule.ts), so every host gets the same arguments.
 * After the app quit, phones, macOS and Windows deliver on time, and a tap starts the app. Windows
 * keeps the next 32 of a repeating one, counted from when the app last ran. Linux delivers only while
 * the app runs (the web: while the page is open), and so do taps: what came due meanwhile shows at the
 * next launch. A Linux session without a notification server is UNSUPPORTED.
 */
export const localNotifications: LocalNotifications = Object.freeze({
  ...raw,
  isSupported: (name: (keyof LocalNotificationsApi & string) | NotificationExtra) =>
    isExtra(name) ? raw.isSupported("schedule") && isShown(name) : raw.isSupported(name),
  listen: <E extends keyof LocalNotificationsEvents>(
    event: E,
    listener: (data: LocalNotificationsEvents[E]) => void,
    options?: ListenOptions,
  ) =>
    event === "action"
      ? raw.listen("action", (press) => (listener as (data: NotificationAction) => void)(actionOf(press)), options)
      : raw.listen("received", listener as (data: NotificationEvent) => void, options),
  schedule: checked(
    (args) => normalizeSchedule(args, Date.now(), globalThis.document?.documentElement?.lang),
    (asked) => calls.schedule(platform === "web" ? withAddresses(asked) : asked),
  ),
  cancel: checked(
    (args) => ({ ids: checkIds(args, "cancel") }),
    (args) => {
      calls.cancelled(args.ids);
      return calls.after(() => raw.cancel(args));
    },
  ),
  getPending: () => calls.after(() => raw.getPending()),
  getDelivered: () => calls.after(() => raw.getDelivered()),
  removeDelivered: checked(
    (args) => ({ ids: checkIds(args, "removeDelivered") }),
    (args) => {
      calls.cleared(args.ids);
      return calls.after(() => raw.removeDelivered(args));
    },
  ),
  removeAllDelivered: () => {
    calls.cleared();
    return calls.after(() => raw.removeAllDelivered());
  },
});

/** Calls `handler` for every tapped notification or button while mounted, including the one that launched the app. */
export function useNotificationAction(handler: (event: NotificationAction) => void): void {
  usePluginEvent(localNotifications, "action", handler);
}

/** Calls `handler` for every notification shown while the app is in the foreground. */
export function useNotificationReceived(handler: (event: NotificationEvent) => void): void {
  usePluginEvent(localNotifications, "received", handler);
}

export { addInterval, nextOccurrence, normalizeSchedule, type ScheduledNotification } from "./schedule.ts";
