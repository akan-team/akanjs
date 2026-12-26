---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/devkit": patch
---

An app on iOS and Android can find Bluetooth LE devices, such as a heart-rate strap, a thermometer or a lock, and read
and write their values. Name `permissions: ["bluetooth"]` under `native`, then:

```ts
import { connectDevice, scanDevices } from "akanjs/client/native/bluetooth";

const stop = scanDevices({ services: ["180d"] }, setDevices);
const strap = await connectDevice(id, { reconnect: true });
await strap.subscribe("180d", "2a37", (value) => setRate(value.getUint8(1)));
```

- Every value arrives, in order, as a `DataView`, from several devices at once.
- `write` takes any length and splits it for the device.
- With `reconnect: true` a lost device comes back with its subscriptions, and `onState` tells the page.
- In Chrome and Edge, `pickDevice` opens the browser's own list. Safari, Firefox and desktop apps have nothing yet:
  `bluetooth.isSupported("connect")` is false there.

It is a preview: no real phone has tried it yet, so try your device before you ship. An app without the permission is
built as before. The new page **Native → Bluetooth Devices** has the rest.

API-compatible: only new names, and `"bluetooth"` in `NativePermission`.
