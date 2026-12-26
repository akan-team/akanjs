# desktopPush Service Abstract
Tells a person's desktop apps of a push over the connection each app keeps to this server, and keeps what was not confirmed.

## Rules
- `NotificationService.push()` is the way in; it judges the person's settings and calls this service for the tokens whose
  provider is `akan`. The background part of the app (the `push` plugin) keeps the connection; the page only registers.
- A device opens its WebSocket with its key as the bearer (43 base64url characters, in the handshake's `Authorization` or
  as the socket's credential). `DesktopDevice` hashes the key and compares it with the `token` the call names, before
  anything is read from the database, then asks whether that person still has the token and whether the session that
  registered it still lives. The stored token opens nothing. A refusal (401, 403) ends the app's registration for good.
- A device joins the room `desktopMessages(userId, token)` first and asks `waitingDesktopMessages` after it, so nothing
  falls between the two. It may hear one message twice: it shows each `messageId` once and confirms it with
  `confirmDesktopMessages`.
- A message is kept before it is sent. Unconfirmed, it waits an hour or until its `expireAt`, at most 20 to a device, the
  newest of each `tag`. A number for the badge alone waits as one message of its own kind.
- Taking the token off, signing its session out (a password change, a restriction and a removed account included) or moving
  the device to another account forgets what waits and closes the connection on every server, after the transaction it
  happened in.
- The log names no text of a message.

## Workflow
- register the hash -> connect with the key -> join the room -> read what waits -> show -> confirm -> signed out: closed.
