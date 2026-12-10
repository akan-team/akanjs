---
"akanjs": minor
"@akanjs/native": minor
---

feat(native): iOS Live Activities on the lock screen and the Dynamic Island

`widgets.liveActivities: { kinds }` in a native target adds Live Activities to the iOS widget extension, and `widgets.kinds` is now optional so an app may have either or both. The page stores one template per kind with `liveActivity.setTemplate` (`akanjs/client/native/live-activity`): `lockScreen`, the island's `compactLeading`, `compactTrailing` and `minimal`, and the `expanded*` regions, each a node tree of the same `w.*` shorthands as a widget. `start({ kind, data, push })` shows one, `update` and `end` change it by id, and `list`, `getStatus` and the `state`, `pushToken`, `pushToStartToken` and `started` events report it.

A server updates or ends an activity, or starts one while the app is not running, with `ApnsClient.sendLiveActivity(token, { event, data, alert })` in `libs/util`: the token is the activity's `pushToken` (started with `push: true`) or, for `start`, the app's push-to-start token.

- An activity carries only its data, at most 4 KB as JSON; the template stays in the App Group, so a push never resends it.
- `frequentUpdates: true` asks iOS for more than its hourly push budget, which the user can allow per app.
- The Live Activity takes one of the extension's ten places, so `widgets.kinds` holds at most nine beside it.

Upgrading needs no step.
