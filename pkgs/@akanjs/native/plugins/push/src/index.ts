import { definePlugin } from "../../../packages/core/src/index.ts";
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
  /** "tap" for the notification itself, else the action's identifier. */
  actionId: string;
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

export interface PushApi {
  checkPermission(): Promise<{ display: PushPermissionState }>;
  /** Asks for permission to show notifications (Android 13+ and iOS; granted earlier on older Android). */
  requestPermission(): Promise<{ display: PushPermissionState }>;
  /** Registers with APNs or FCM; resolves with the token. A later change arrives as "token". */
  register(): Promise<PushToken>;
  /**
   * Stops pushes to this installation (APNs unregister; FCM deletes the token) and forgets who wrote, which the system
   * keeps for `push.ios.senderPhoto` and `push.android.senderPhoto`: call it when a person signs out of such an app.
   */
  unregister(): Promise<void>;
  setForegroundPresentation(args: PushPresentation): Promise<void>;
  /**
   * Desktop: opens the connection the messages arrive on, once the server has stored the token, and keeps it from then
   * on, across restarts of the app and with no window open. Ends at unregister() and when the server lets the token go.
   */
  connect(args: PushConnect): Promise<void>;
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
   * The user tapped a push. The tap that launched the app is kept until the first listener, and each tap arrives once.
   * Its data is input, like a link's: a page it opens checks what it may do.
   */
  action: PushAction;
  /**
   * Desktop: the server let this token go (the person signed out or was signed out, push was turned off, another device
   * took its place). The connection has ended and the key is gone; register() makes a new one.
   */
  revoked: { token: string };
}

export const push = definePlugin<PushApi, PushEvents>("push", {
  methods: ["checkPermission", "requestPermission", "register", "unregister", "setForegroundPresentation", "connect"],
  events: ["token", "received", "action", "revoked"],
});

/** Subscribes to a push event for the component's lifetime. */
export function usePushEvent<E extends keyof PushEvents & string>(
  event: E,
  handler: (data: PushEvents[E]) => void,
): void {
  usePluginEvent(push, event, handler);
}
