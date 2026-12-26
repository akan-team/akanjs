# fileUploadKey Abstract

What `startFileUpload` answers: the file's id and the key its parts are sent with (`addFilePart`).

## Rules

- The key is an opaque random token; the file's row keeps only its hash.
- It takes the parts of its one file, each of exactly `partSize` bytes but the last, any number of times.
- It ends at `expiresAt` (24 hours unless `upload.keyHours` says otherwise, seven days at most) and when the session that
  asked for it is signed out.
