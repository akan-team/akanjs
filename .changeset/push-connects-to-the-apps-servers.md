---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/native": patch
---

Push on a desktop connects to the servers the app is made for: the one the build calls, those of `allowedServerOrigins`
in `native`, the server a desktop app carries, and in a dev build the dev server of this computer. For any other address
`connect` of `akanjs/client/native/push` answers `NOT_ALLOWED`, and the message names the setting.

The app looks at the address it kept each time it starts. When a new release no longer lists that server, it lets the
registration go, and the next page registers this computer again.

An app that moves between servers with `setServerOrigin` lists them in `allowedServerOrigins` already, so it changes
nothing.

API-compatible: push on a desktop is new in 4.0.3, so no stable version changes, and the declarations only gain members.
