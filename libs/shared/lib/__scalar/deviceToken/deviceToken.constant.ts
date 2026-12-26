import { dayjs, enumOf } from "akanjs/base";
import { via } from "akanjs/constant";

export class PushProvider extends enumOf("pushProvider", ["apns", "fcm", "akan"] as const) {}

export class DevicePlatform extends enumOf("devicePlatform", [
  "ios",
  "android",
  "web",
  "macos",
  "windows",
  "linux",
] as const) {}

export class DeviceToken extends via((field) => ({
  token: field(String),
  provider: field(PushProvider, { default: "fcm" }),
  platform: field(DevicePlatform, { default: "web" }),
  deviceId: field(String).optional(), // a random id the client keeps for its installation, so a rotated token replaces the one it had
  sessionId: field(String).optional(), // the sign-in session that registered it; absent on tokens registered before it was recorded
  draws: field([String]).optional(), // what the app on it draws in a push, as its own registration said: `buttons:<name>`
  updatedAt: field(Date, { default: () => dayjs() }),
})) {}
