---
"akanjs": patch
---

In `libs/shared` and `libs/util`, a push notification survives a busy moment at Apple or Google, and more of it can be
said.

- A push that was answered "too busy" (APNs 429, 500 and 503, FCM's internal error) or never got a connection is sent
  again up to three times within seven seconds. It was lost before. One whose connection was cut may have arrived, so it
  goes again only under a `tag`, where a second one takes the first one's place in the tray. One whose `tag` a newer
  push used meanwhile is left out. `push()` waits that long at most, so call it with `void`.
- A phone that never answers holds up its own push alone. Everybody after the first hundred devices waited 20 seconds.
- `push()` takes `sender` (a name and a picture), `subtitle` and `expireAt`, after which a device that was out of reach
  is told nothing.
- The number on an iPhone's icon can go down. Hand `notificationService.useBadgeCounter` a function that counts what
  each person has not read: every push then carries its receiver's own number, and `syncBadgeOfUser(userId)` sends the
  number alone. Without a counter nothing changes.
- A text over 500 characters is cut to that. Apple and Google refuse a notification over 4 KB, so nobody got a long one.

API-compatible: `PushPayload` and `PushNotificationMessage` gain optional fields, `PushNotificationServer` gains
`sendBadge`, `buildFcmPayload` and `clipped`, and `FcmClient` is new.
