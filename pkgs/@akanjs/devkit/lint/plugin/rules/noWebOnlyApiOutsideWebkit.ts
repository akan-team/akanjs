import { defineRule } from "../ruleKit";

// `Notification` only through its static entry points: the name is also a model (`Notification.View`, `cnst.Notification`).
const messageIdOfApi: Record<string, string | undefined> = {
  "navigator.share": "share",
  "navigator.canShare": "share",
  "navigator.serviceWorker": "worker",
  "Notification.requestPermission": "worker",
  "Notification.permission": "worker",
  "navigator.geolocation": "geolocation",
  "navigator.vibrate": "vibrate",
};

export const noWebOnlyApiOutsideWebkit = defineRule(
  "warn",
  {
    share:
      "Android's WebView has no Web Share, so this does nothing in the app. Move it into a `webkit/` hook that branches on `isNativeApp()` from `akanjs/client`; the runtime's `share` plugin is the app side.",
    worker:
      "A native app page has no service worker or Notification API. Keep this in a `webkit/` hook behind `isNativeApp()`; native push is `push` from `akanjs/client/native/push`, and `usePushNotification` in libs/util wraps both.",
    geolocation:
      "`navigator.geolocation` skips the app's location plugin and its permission flow. Use `useGeoLocation` from `akanjs/webkit`.",
    vibrate: "iOS has no `navigator.vibrate`. Use `haptics` from `akanjs/client/native/haptics` in a `webkit/` hook.",
  },
  (context) => ({
    MemberExpression: (node) => {
      if (node.computed || node.object.type !== "Identifier" || node.property.type !== "Identifier") return;
      const messageId = messageIdOfApi[`${node.object.name}.${node.property.name}`];
      if (messageId) context.report({ node, messageId });
    },
  }),
);
