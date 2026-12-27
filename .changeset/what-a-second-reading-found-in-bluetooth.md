---
"@akanjs/native": patch
---

Bluetooth LE in an app answers more often as the reference says, where the device or the system does the unexpected.

- Everywhere: a device that says it has other services while a reconnect sets its subscriptions again is heard. The
  connection kept the old services before.
- Linux: a computer without a Bluetooth radio is `unsupported` at once, not `INTERNAL` after ten seconds.
- Linux: a scan that starts at the same moment as another program's no longer keeps every later scan from starting, and
  `onError` of `scanDevices` hears when a second adapter refuses to go on with a scan.
- Linux: a device that the user removes in the settings while it connects is out of reach, where `reconnect: true` waited
  for good. A subscription cut off by a change of services is set again.
- Windows: the question whether to pair closes when the pairing is over, and after a minute without an answer. Whatever
  Windows calls it, a device that goes during a call is `NOT_FOUND` and not `INTERNAL`.
