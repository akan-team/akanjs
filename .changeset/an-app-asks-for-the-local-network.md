---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/devkit": patch
---

API-compatible: `akanjs/client/native/local-network` and the optional setting `native.localNetwork` are new.

An app can ask for the local network: a server in the shop, a printer, a camera on the same Wi-Fi. Set
`native.localNetwork: { access: true }` and call `localNetwork.requestPermission()` from
`akanjs/client/native/local-network` before the first connection.

With `native.android.targetSdk: 37`, Android 17 lets no local address answer until the user agreed, not even to the
page's own `fetch`, and until now nothing asked for it
(https://developer.android.com/privacy-and-security/local-network-permission). iOS and macOS ask by themselves and now
show a text that names your app; they never tell the answer, so `access` is `unknown` there.

An app without the setting is built as before. The new page **Native → Local Network** shows what each system does.
