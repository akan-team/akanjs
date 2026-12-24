export interface PushNotificationSender {
  name: string;
  // An absolute URL: Google and the browser fetch it from outside the app.
  avatarUrl?: string;
}

export interface PushNotificationMessage {
  title: string;
  // The line under the title on iOS; Android and the web have none, so it goes in front of the body there.
  subtitle?: string;
  body: string;
  imageUrl?: string;
  url?: string;
  // Collapse key. Web notifications with the same tag replace each other; APNs/FCM collapse on the same value.
  tag?: string;
  badge?: number;
  // Past this a phone that was off or out of reach is told nothing; unset, Apple and Google keep it for weeks.
  expireAt?: Date;
  // Who a message is from: the name stands in for an unset `subtitle`, the picture for the app's icon on the web.
  sender?: PushNotificationSender;
  data?: Record<string, string>;
}

export interface PushTarget {
  token: string;
  provider: "apns" | "fcm";
}

export interface PushSendResult {
  successCount: number;
  failureCount: number;
  // Tokens APNs or FCM reported as gone. The caller drops them so a device that was reinstalled is not retried forever.
  invalidTokens: string[];
}

export interface MessageOptions {
  android: {
    ttl?: number;
    notification: {
      sound: "default";
      defaultVibrateTimings: true;
      defaultSound: true;
      defaultLightSettings: true;
      imageUrl?: string;
      tag?: string;
    };
  };
}
