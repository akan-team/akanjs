---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/devkit": patch
---

A sensor or a watch goes on sending to an app on iOS and Android while the phone is in a pocket. Name it in
`akan.config.ts`, `native: { permissions: ["bluetooth"], background: ["bluetooth"] }`, and keep a device the user picked:

```ts
import { keepDevice, onKeptDevice } from "akanjs/client/native/bluetooth-background";

await keepDevice(id, { title: "Your heart rate", subscribe: [{ service: "180d", characteristic: "2a37" }] });
onKeptDevice(({ connected, values, lost }) => draw(values));
```

- The phone connects each time the device comes near, until `releaseDevice(id)`. iOS starts the app for it when the app
  is not in memory.
- The new `device` handler of `background.ts` gets the values while no page on the screen listens, at most about once a
  minute. What it fails to send comes again.
- Values nobody had yet wait in a file and arrive once. Beyond 1 MB for a device the oldest go, and `lost` counts them.
- The device belongs to the person who was signed in: it is let go and its values are deleted when they sign out.
  `background.left()` hands over the rest once more and says how many are left.
- Android shows a notification with your title for as long as a device is kept.
- After the user swiped the app away or switched Bluetooth off and on, an iPhone waits until they open the app.
- A browser and the desktops answer `UNSUPPORTED`.

It is a preview: no real phone has tried it yet. An app with `permissions: ["bluetooth"]` alone is built as before: no
service and no background mode.

API-compatible: `NativeBackground` takes one more name, `background()` one more handler, and
`akanjs/client/native/bluetooth-background` is new.
