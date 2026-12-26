---
"akanjs": patch
---

A large file goes up in parts, and a phone sends on while the app is closed. `st.do.sendFileInParts(file, type, { title, network, onFile })` of `libs/shared` hands `onFile` the file's record at once, still `uploading`; store its id, and it turns `active` with its url once the last part is there.

- A line that breaks repeats one part of 8 MB and not the whole file.
- In an app with `native: { background: ["transfers"] }` the system sends the parts, and the app may be closed once `onFile` was called. A file the server refused is told by `Auth.User` when the app is open again. `"transfers"` now brings the `filesystem` plugin with it. Elsewhere the page sends the parts, and closing it ends the upload.
- A file may be up to 2 GB and take 24 hours. The options `upload: { maxFileBytes, keyHours }` change both, up to 15 GB and 168 hours. Parts sent after a sign-out are refused. Pictures keep the limit of 100 MB.
- `addFiles` and everything built on it work as before.
- For the plugin alone: `transfers.upload` takes `parts: { size, field }`, and `forget: true` for a file that is deleted once sent and whose `end` nobody waits for. One the server refused stays in `list()` as `failed` until it is cancelled.

An app that copied `libs/shared` gets this with its next update of the library. New fields of `File` are empty on older records, so no migration is needed. Call `sendFileInParts` once every server runs this version: an older one does not know the parts, and its clean-up gives up a file that comes in parts.

API-compatible: `UploadOptions` of the `transfers` plugin takes two more fields.
