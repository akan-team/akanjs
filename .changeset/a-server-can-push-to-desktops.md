---
"akanjs": patch
---

The server's half of push for desktop apps. Deploy the server before you release a desktop app that registers for push: an
older server does not know such a device and refuses its token.

A stored `DeviceToken` can hold the provider `akan` and the platforms `macos`, `windows` and `linux`, and
`notificationService.push()` sends to such a device over a connection to your own server. What the device does not confirm
waits for it: at most 20 messages, the newest of each `tag`, for an hour or until `expireAt`. The server keeps only the
hash of the device's key, and signing out closes the connection. Phones and browsers get their pushes as before.

`WsCredentialRevocation.revoke({ sha256: [hash] })` closes the sockets that were opened with a random key instead of a
JWT, named by the SHA-256 of that key.

API-compatible: one more claim that `revoke` and `recheckRooms` understand. Nothing changes for a socket opened with a JWT.
