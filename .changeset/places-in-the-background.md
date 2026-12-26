---
"akanjs": patch
---

The phone wakes an app where its user comes to a place or leaves it, also while the app is not running:

```ts
// akan.config.ts
native: {
  permissions: ["location"],
  background: ["places"],
  ios: { infoPlist: { NSLocationAlwaysAndWhenInUseUsageDescription: "Tells you when your order is ready near the shop." } },
},
```

```ts
import { places } from "akanjs/client/native/places";

await places.requestPermission(); // while in use
await places.requestPermission(); // at all times
await places.set({ places: [{ id: "shop", latitude: 37.5665, longitude: 126.978, radius: 150 }] });
```

- The new `place` handler of `background.ts` gets `{ id, event: "enter" | "leave", at }`. A page on the screen that listens for `place` gets it instead.
- At most 20 places, 100 meters or wider. An iPhone notices within minutes. Android looks every half hour, so a short visit may pass unseen there.
- It needs the location at all times, so the build stops without your own words for why. Both stores ask for them too, and a release build prints what to prepare.
- Android watches without a Google library.
- The places belong to the person signed in: once they sign out none is watched, and the app sets them again after a sign-in.
- A browser and the desktops answer `UNSUPPORTED`.

It ran on the iPhone simulator and an Android emulator, not on a real phone yet.

An app that does not name it is built as before.

API-compatible: `NativeBackground` takes one more name, `background()` one more handler, and `akanjs/client/native/places` is new.
