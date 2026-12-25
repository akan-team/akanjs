# deviceToken Abstract
Holds where one device receives pushes (its token and how to send); `notiInfo.deviceTokens` collects them per user.

## Rules
- `provider` chooses the sender: `apns` straight from the server to APNs, `fcm` through firebase-admin. An iOS app is `apns`; an
  Android app and a browser are `fcm`.
- One user has one entry per `token` and per `deviceId`. Registering again replaces the earlier one.
- The server writes `updatedAt` and `sessionId` as it registers, whatever the client sent. `sessionId` is the sign-in session of
  that request, and signing it out remotely drops the token too. A token from before this field has none.
