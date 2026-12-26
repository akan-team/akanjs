---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/devkit": patch
---

API-compatible: `pickService`, `discoverServices` and the optional setting `native.localNetwork.services` are new.

An app can find a printer, a TV or a server on the local network by the type it announces with Bonjour. List the types
in `native.localNetwork: { services: ["_ipp._tcp"] }`; both calls are in `akanjs/client/native/local-network`.

- `localNetwork.pickService({ type })` opens the system's own picker on Android and needs no permission: the app may
  connect to the one the user picks. Where there is no such picker (iOS, macOS, an Android without current system
  updates) it rejects with `UNSUPPORTED`, and your page shows its own list.
- `discoverServices(type, (services) => …, { onError })` gives your page the whole list each time a service comes,
  changes or leaves, on Android, iOS and macOS. It ends with the function it returns, or when the page leaves.

Windows, Linux and browsers answer `UNSUPPORTED`. An app without the setting is built as before.
