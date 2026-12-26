---
"akanjs": patch
---

The server's half of push for desktop apps. Nothing a person can use is there yet: a desktop app that registers for push
comes in a later version, and this one goes out first so that every server of an app already knows such a device.

A stored `DeviceToken` can hold the provider `akan` and the platforms `macos`, `windows` and `linux`, and
`notificationService.push()` sends to such a device over a connection to your own server. What the device does not confirm
waits for it: at most 20 messages, the newest of each `tag`, for an hour or until `expireAt`. The server keeps only the
hash of the device's key, and signing out closes the connection. Phones and browsers get their pushes as before.

`WsCredentialRevocation.revoke({ sha256: [hash] })` closes the sockets that were opened with a random key instead of a
JWT, named by the SHA-256 of that key.

API-compatible: one more claim that `revoke` and `recheckRooms` understand. Nothing changes for a socket opened with a JWT.
