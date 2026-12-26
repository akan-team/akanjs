---
"akanjs": patch
---

An app does work while nobody looks at it. Write `background.ts` beside `akan.config.ts`, and its handlers run in a page without a window: on a phone the system woke for a silent push, or when a transfer ends after the app left the screen.

```ts
import { fetch } from "@apps/myapp/client";
import { background } from "akanjs/client";
import { badge } from "akanjs/client/native/badge";

export default background({
  push: async ({ data }) => {
    if (data.kind !== "chat") return false;
    if (badge.isSupported("set")) await badge.set({ count: await fetch.countUnreadChats() });
  },
});
```

- `push` needs `permissions: ["push"]`, `transfer` needs `background: ["transfers"]`. The build warns about a handler nothing calls.
- `sendSilent(targets, { data })` of the push server in `libs/util` sends such a push. Phones deliver it when they see fit, a few an hour at most, and an iPhone none after its user swiped the app away. It skips browsers and desktop apps.
- A page in front that listens for `received` or `end` gets the event as before. An event whose handler fails waits for the next page that listens.
- One event at a time, 25 seconds each. `fetch`, `storage` and the plugins that need no window work there; the build refuses a component or a store.
- What waits on the device belongs to the person who was signed in when it came. It goes when they sign out or somebody else signs in, transfers included: they end without an `end`. `background.left()` says before a sign-out how much there is. A session that ends by itself deletes nothing. The token's claims with an `id`, `sub` or `userId` say who somebody is, so another plan is the same person.
- `background.run("push", { data })` tries a handler in a debug build.

On Android a push that came while the app was not in front reached no page before. In an app with a `push` handler it is kept now.

It ran on the iPhone simulator and an Android emulator, not on a real phone yet.

An app without `background.ts` is built as before.

API-compatible: `background` in `akanjs/client`, `akanjs/client/native/background`, `late` of a push message and `signedOut` of the `akan:auth` event are new.
