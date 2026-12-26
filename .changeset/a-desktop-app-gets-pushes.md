---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/native": patch
---

A macOS, Windows or Linux app gets push notifications, from your own server and with no console or key to set up. Add
`permissions: ["push"]`, as for a phone; the page code and `notificationService.push()` stay the same. The switch of
`Notification.Util.PushSetting` shows on desktops too, a click opens the push's `url`, and `badge` sets the number on the
app's icon.

The app holds one connection to your server while it runs, with every window closed too, and takes it up again by itself
after sleep, a lost network or a restart of the server. Nothing arrives while the app is closed: the newest 20 messages wait
for up to an hour and show at the next start. A message shows once. Signing out ends the connection and throws away the key
the app connects with, which no page ever sees.

`desktop: { quitOnLastWindowClosed: false }` in `native` keeps the app running when its last window closes. Without it an
app quits with its last window, as before.

People get this with the next release of the desktop app. Until then `usePushNotification()` answers `unsupported` there.
`connect` and `revoked` of `akanjs/client/native/push` are for `libs/util`, which calls them for you.

API-breaking: `PushToken` of `akanjs/client/native/push` has the provider `akan` and the platforms `macos`, `windows` and `linux` too. Take `libs/util` and `libs/shared` of this version, or add the values to a type of your own that holds a token.
