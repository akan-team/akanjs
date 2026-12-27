# deviceToken Abstract
Holds where one device receives pushes (its token and how to send); `notiInfo.deviceTokens` collects them per user.

## Rules
- `provider` chooses the sender: `apns` straight from the server to APNs, `fcm` to FCM. An iOS app is `apns`; an
  Android app and a browser are `fcm`. A desktop app is `akan`: the server tells it itself, over the connection the app
  keeps open (`_desktopPush`).
- The `token` of an `akan` device opens nothing. The device makes 32 random bytes and keeps them, written as 43 base64url
  characters; the token is the hex SHA-256 of that text, and anything else is refused at registration.
- One user has one entry per `token` and per `deviceId`. Registering again replaces the earlier one.
- The server writes `updatedAt` and `sessionId` as it registers, whatever the client sent. `sessionId` is the sign-in session of
  that request, and signing it out remotely drops the token too. A token from before this field has none.
- `draws` is what the app on the device said it draws in a push (`buttons:<name>`), as its last registration answered. An app
  from before the field says nothing, and gets the push it always got.
