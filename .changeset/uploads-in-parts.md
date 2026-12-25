---
"akanjs": patch
---

A large file goes up in parts, and a phone app may be closed meanwhile. `st.do.sendFileInParts(file, type, { title, network, onFile })` of `libs/shared` hands `onFile` the file's record at once, still `uploading`; store its id, and it turns `active` with its url once the last part is there.

- A line that breaks repeats one part of 8 MB and not the whole file.
- In an app with `native: { background: ["transfers"] }` the system sends the parts, also after the app was closed. That name now brings the `filesystem` plugin with it. Elsewhere the page sends them, and closing it ends the upload.
- A file may be up to 2 GB and take 24 hours. The options `upload: { maxFileBytes, keyHours }` change both, up to 168 hours. A sign-out ends the uploads of that session. Pictures keep the limit of 100 MB.
- `addFiles` and everything built on it work as before.
- For the plugin alone: `transfers.upload` takes `parts: { size, field }`, and `forget: true` for a file that is deleted once sent and whose `end` nobody waits for.

An app that copied `libs/shared` gets this with its next update of the library. New fields of `File` are empty on older records, so no migration is needed.

API-compatible: `UploadOptions` of the `transfers` plugin takes two more fields.
