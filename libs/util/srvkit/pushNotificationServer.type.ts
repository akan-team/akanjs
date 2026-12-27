export type PushSenderKind = "user" | "agent" | "system";

export interface PushNotificationSender {
  id?: string;
  name: string;
  // An absolute URL, or a path of the app: Google and the browser fetch it from outside.
  avatarUrl?: string;
  kind?: PushSenderKind;
}

export interface PushNotificationMessage {
  title: string;
  // The line under the title on iOS; Android and the web have none, so it goes in front of the body there.
  subtitle?: string;
  body: string;
  imageUrl?: string;
  // A path opens in the phone app, and in a browser on the host it subscribed on.
  url?: string;
  // The whole address a browser opens, where the site it subscribed on is not the one the news is from.
  webUrl?: string;
  // Collapse key. Web notifications with the same tag replace each other; APNs/FCM collapse on the same value.
  tag?: string;
  // Notifications of one group stand together; without it an iPhone groups by `tag`. A browser groups none.
  group?: string;
  // A file of the app's `native.sounds` without `.wav`. An app that has none of that name plays the usual sound.
  sound?: string;
  badge?: number;
  // Past this a phone that was off or out of reach is told nothing; unset, Apple and Google keep it for weeks.
  expireAt?: Date;
  // Group or channel name for communication notifications; unset in 1:1 talks.
  conversationTitle?: string;
  // Who a message is from: the name stands in for an unset `subtitle`, the picture for the app's icon on the web.
  sender?: PushNotificationSender;
  // The name the app registered them by. A device that does not draw them gets the same push without.
  buttons?: string;
  data?: Record<string, string>;
}

export interface PushTarget {
  token: string;
  // An `akan` token is a desktop app's, which `NotificationService.push()` reaches and this server does not.
  provider: "apns" | "fcm" | "akan";
  // A stored device's own, which leaves browsers out of a silent push.
  platform?: string;
  // What it said it draws itself as it registered, `buttons:<name>`, `group` and `sounds`.
  draws?: string[];
  // Lets this one device answer the push's buttons while its app is closed; without it they open the app.
  ticket?: string;
}

// What a phone app is told without its user: the `push` handler of its background.ts, or the page that is open.
export interface SilentPush {
  data: Record<string, string>;
  // Of several with one tag, a phone that was out of reach gets the newest.
  tag?: string;
  expireAt?: Date;
}

export interface PushSendResult {
  successCount: number;
  failureCount: number;
  // Tokens APNs or FCM reported as gone. The caller drops them so a device that was reinstalled is not retried forever.
  invalidTokens: string[];
}
