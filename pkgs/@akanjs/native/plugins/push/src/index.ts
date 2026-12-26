import { type CallOptions, definePlugin, type Plugin } from "../../../packages/core/src/index.ts";
import { usePluginEvent } from "../../../packages/react/src/index.ts";

// Remote notifications (akanjs readiness O6-2): APNs directly on iOS (no Firebase), Firebase Cloud
// Messaging on Android (the pinned, opt-in FCM module: native/android/maven.lock.json). The server
// sends to the token's provider: APNs with the app's .p8 key, FCM with the project's service account.
// A desktop app has no such service: it keeps a connection of its own to the app's server (desktop.ts). The web has none
// (UNSUPPORTED). Android needs android.googleServices (google-services.json).

/** C1 permission states. Android reports "prompt-with-rationale" after one refusal. */
export type PushPermissionState = "granted" | "denied" | "prompt" | "prompt-with-rationale";

/** "akan": the app's own server, over the connection a desktop app keeps to it. */
export type PushProvider = "apns" | "fcm" | "akan";

/**
 * Where the server sends: an APNs device token (hex), an FCM registration token, or the SHA-256 of the key a desktop app
 * keeps in the system's secret store, which no page ever sees.
 */
export interface PushToken {
  token: string;
  provider: PushProvider;
  platform: "ios" | "android" | "macos" | "windows" | "linux";
  /**
   * What this app draws in a push, `buttons:chat` for the buttons registered as `chat`, and `answers` when it tells the
   * server of a pressed one itself. The server keeps it with the token and sends a push as it always was to a device that
   * does not name what it asks for.
   */
  draws?: string[];
}

/** One text, or one for each language of the app: `{ en: "Reply", ko: "답장" }`, the first where the page's is missing. */
export type PushButtonTitle = string | Record<string, string>;

export interface PushButton {
  /** What the "action" event names. */
  id: string;
  title: PushButtonTitle;
  /** Asks for a text first. A browser has no field for one: there the button only opens the app. */
  input?: boolean;
  /** Answers on a locked phone. Without it the person unlocks first, because the button acts as that person. */
  locked?: boolean;
  /** Opens the app and arrives as "action", though the server takes the other buttons while the app is closed. */
  opens?: boolean;
}

/** By the name a push asks for. Android shows three buttons at most, and a browser two. */
export type PushButtons = Record<string, readonly [PushButton, PushButton?, PushButton?]>;

/** A button as the phone keeps it, its title in one language. */
export interface PushDrawnButton {
  id: string;
  title: string;
  input?: boolean;
  locked?: boolean;
  opens?: boolean;
}

export interface PushDrawnSet {
  name: string;
  buttons: PushDrawnButton[];
}

/** Where the device tells a pressed button while the app is closed. */
export interface PushAnswers {
  /** The server's address for them, which takes `{ ticket, button, text }` with the ticket the push brought. */
  url: string;
  /** What the notification says in front of an answer that could not be delivered: "Not sent". */
  notSent: string;
}

/** Whose messages a desktop app fetches, and where. */
export interface PushConnect {
  /** The server's WebSocket address, e.g. wss://example.com/api/ws. */
  url: string;
  userId: string;
}

export interface PushMessage {
  /** APNs: the notification's request identifier. FCM: the message id. */
  id?: string;
  title?: string;
  body?: string;
  /** The payload's own keys: APNs userInfo without "aps", FCM data. */
  data: Record<string, unknown>;
  /** It arrived earlier, in an app with a `push` handler in its `background.ts` that could not take it then. */
  late?: boolean;
}

export interface PushAction {
  /** "tap" for the notification itself, else the button's `id`. */
  actionId: string;
  /** What the person typed at a button with `input`. */
  text?: string;
  message: PushMessage;
}

/** How a push that arrives while the app is in front is shown. Default: not shown (the page gets "received"). */
export interface PushPresentation {
  banner?: boolean;
  list?: boolean;
  sound?: boolean;
  badge?: boolean;
  /**
   * Not shown when its `data[key]` is one of `values`, e.g. the chat room on screen: `{ key: "url", values: [path] }`.
   * It still arrives as "received".
   */
  except?: PushPresentationExcept;
}

export interface PushPresentationExcept {
  key: string;
  values: string[];
}

export interface PushNativeApi {
  checkPermission(): Promise<{ display: PushPermissionState }>;
  /** Asks for permission to show notifications (Android 13+ and iOS; granted earlier on older Android). */
  requestPermission(): Promise<{ display: PushPermissionState }>;
  register(args?: { buttons?: PushDrawnSet[]; answers?: PushAnswers }): Promise<PushToken>;
  /**
   * Stops pushes to this installation (APNs unregister; FCM deletes the token) and forgets who wrote, which the system
   * keeps for `push.ios.senderPhoto` and `push.android.senderPhoto`: call it when a person signs out of such an app.
   */
  unregister(): Promise<void>;
  setForegroundPresentation(args: PushPresentation): Promise<void>;
  /**
   * Desktop: opens the connection the messages arrive on, once the server has stored the token, and keeps it from then
   * on, across restarts of the app and with no window open. Ends at unregister() and when the server lets the token go.
   * NOT_ALLOWED for a server that is neither the one the app is made for nor in `native.allowedServerOrigins`.
   */
  connect(args: PushConnect): Promise<void>;
}

export interface PushRegisterOptions {
  /**
   * The buttons a push may name, in place of the ones registered before; the titles are taken in the page's language.
   * Left out, the ones registered before stay. An app from before this option takes none, and its token says so.
   */
  buttons?: PushButtons;
  /** With `buttons`: a push that brings a ticket has them answered here, without opening the app. */
  answers?: PushAnswers;
}

export interface PushApi extends Omit<PushNativeApi, "register"> {
  /** Registers with APNs or FCM; resolves with the token. A later change arrives as "token". */
  register(args?: PushRegisterOptions): Promise<PushToken>;
}

export interface PushEvents {
  /**
   * The token changed (FCM refreshes it; APNs after a restore; a desktop's when the app moved to another server). Send
   * it to the server again. A change
   * while no page listened is kept (the latest, on Android across restarts too) and goes to the first listener.
   */
  token: PushToken;
  /** A push arrived while the app runs (shown or not, per setForegroundPresentation). */
  received: PushMessage;
  /**
   * The user tapped a push or one of its buttons, which counts only in a notification the app drew. The tap that launched
   * the app is kept until the first listener, and each tap arrives once. Its data is input, like a link's: a page it
   * opens checks what it may do. A button answered without the app (`answers`) does not arrive here.
   */
  action: PushAction;
  /**
   * Desktop: the server let this token go (the person signed out or was signed out, push was turned off, another device
   * took its place). The connection has ended and the key is gone; register() makes a new one.
   */
  revoked: { token: string };
}

const native = definePlugin<PushNativeApi, PushEvents>("push", {
  methods: ["checkPermission", "requestPermission", "register", "unregister", "setForegroundPresentation", "connect"],
  events: ["token", "received", "action", "revoked"],
});

const titleIn = (language: string, title: PushButtonTitle) =>
  typeof title === "string"
    ? title
    : (title[language] ?? title[language.split("-", 1)[0] ?? ""] ?? Object.values(title)[0] ?? "");

export const pushDrawnSets = (buttons: PushButtons, language: string): PushDrawnSet[] =>
  Object.entries(buttons).map(([name, set]) => ({
    name,
    buttons: set.flatMap((button) => (button ? [{ ...button, title: titleIn(language, button.title) }] : [])),
  }));

export const push = Object.freeze({
  ...native,
  register: async (args?: PushRegisterOptions, options: CallOptions = {}) =>
    await native.register(
      args?.buttons && {
        buttons: pushDrawnSets(args.buttons, document.documentElement.lang),
        ...(args.answers ? { answers: args.answers } : {}),
      },
      options,
    ),
}) as Plugin<PushApi, PushEvents>;

/** Subscribes to a push event for the component's lifetime. */
export function usePushEvent<E extends keyof PushEvents & string>(
  event: E,
  handler: (data: PushEvents[E]) => void,
): void {
  usePluginEvent(push, event, handler);
}
