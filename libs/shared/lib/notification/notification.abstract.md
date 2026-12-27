# notification Abstract
Sends push notifications per user and keeps the ones an administrator wrote.

## Rules
- A push goes to `user.notiInfo.deviceTokens`, each token by its own `provider`: `apns` straight to APNs, `fcm` to
  FCM, `akan` to a desktop app over the connection it keeps to this server (`_desktopPush`). Topics are not used: what a
  person accepts is judged on the server, dead tokens have to be cut, and an FCM topic does not reach an APNs token.
- `NotificationService.accepts` is the one place that decides whether a person gets it: `block` and `disagree` take nothing,
  `fewer` takes `actionRequired` and `essential` alone, a `pauseUntil` in the future takes nothing, and nobody without a token
  is sent to. An announcement to everybody (`type: all`) passes the same judgement.
- A token APNs answers with 410, or both its environments with `BadDeviceToken`, or FCM with
  `registration-token-not-registered`, is dropped from its user there and then; the dead tokens of one send are written once
  per user. A signed-out device's token goes too. Without this, tokens killed by a reinstall pile up, and whoever is handed a
  device gets the last person's notifications.
- `push()` makes no Notification document; those are kept for what an administrator writes (`sendPushNotification`). It writes
  one `pushLog` row for each recipient instead, before the settings are judged, so somebody who muted pushes or has no device
  can still read what they were told. The rows are deleted after 30 days, a departed member's with `leave.purgeAfterDays` if
  that is sooner. A caller whose own row is already the record passes
  `isRecorded: false`.
- A push of the level `advertise` goes to those `UserService.pickAdvertisable` names alone. It names everybody; an app that
  records consent to advertising overrides it.
- An iOS push tries the production APNs and then the sandbox, on every server. An env that names an `environment` keeps to that
  one: name `sandbox` on a server that holds a copy of main's key and tokens, or its pushes reach the phones of real users. A
  server other than main without it says so once in the log at its start.
- Only a push that APNs or FCM called busy, or whose connection did not open, is sent again, up to three times in 7 seconds
  (`ApnsClient`, `FcmClient`). An APNs push that may have arrived is not, nor is one to a device that got a newer notification
  of the same `tag` in the meantime.
- The server decides the number on an iOS app icon, which keeps whatever the last push wrote. An app that passes a function
  counting a user's number to `useBadgeCounter` has `push()` carry the owner's number to each iPhone and desktop, and
  `syncBadgeOfUser` sends the number alone, without a notification.
- A push that names `buttons` carries them only to a device whose `draws` holds that set; every other one gets the same push
  without. On Android such a push is a `data` message, which an older app would not show at all.
- `useAnswers` takes the buttons of a set while the app is closed. The push then carries a ticket (`PushAnswerTicket`) for
  one user, one push and its buttons to each device that says `answers`, and that device posts it to `answerPush`. The ticket
  is no sign-in, but Google and Apple carry it and could give that one answer, so no payment goes by it: it opens this
  endpoint alone, until `expireAt` or three days, and only while the session its device registered on lives. One push takes
  one answer from one person: the same again is told it went well without running, another is refused.
- `image` takes a stored picture. A `PrivFile` goes out under an address signed for it, the storage's own or this server's
  `pushPicture`, which opens that picture alone until `expireAt`, or for a day, seven days at most. Whoever holds the address
  sees it, and Google and Apple carry it. What is no picture, an SVG included, is left out with a warning; the push goes on.
- `group` reaches an Android app only as a `data` message, so only one whose `draws` says `group` gets it. `sound` names an
  Android channel, which an older app would make with the usual sound for good, so it needs `sounds` there.
- A shared library cannot hold texts for every app, so it points to its own module's dictionary by `contentKey`. The locale is
  the app's `defaultLocale`; there is no locale per user yet.
- A kept notification holds who received it (`userId`), and that field is not secret, so the slice's `get` is `Admin`.
- A notification to one person (`type: user`) without a recipient is refused rather than kept: it would reach nobody.
- The endpoints for device tokens are not on MCP: an MCP caller has no device.
- A device registers (`Notification.Zone.Initialize`) only while a live `self` is there, again at the moment of a sign-in
  (`akan:auth`), and when the page comes back from the system settings with notifications allowed (`useDevicePush`).
- Somebody who turned the pushes of this device off is not registered until they turn them on again (`PushOff`, kept on the
  device for each user). The system's permission stays granted, so without the mark the next visit would turn them on.
- An app chooses the pictures of a web push: `pushNoti.webIcon` (the icon) and `pushNoti.webBadge` (the glyph in Android's status
  bar), both paths under its `public/`. Only a badge's alpha channel is drawn, so it has to be a silhouette on a transparent
  background; a filled icon becomes a white square. Unset, the browser draws its own.

## Workflow
- The app or browser gets the permission and registers a token -> a domain event calls `push()` -> each device the person
  accepts it on is sent to by its provider, and dead tokens are cleaned up.
