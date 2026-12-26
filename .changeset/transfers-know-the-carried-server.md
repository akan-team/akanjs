---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/native": patch
---

`transfers` in a desktop app that carries its server (`desktop.server`) reaches that server at the port it has in this
run of the app. To move files to or from another program on the same computer, name it with its port in `connect-src` of
`native.csp`, for example `http://127.0.0.1:9100`.

API-compatible: no call and no setting has another shape.
