# file Abstract
Tracks public file uploads, files fetched from elsewhere, and how far each has got into storage.

## Rules
- A file starts as uploading and becomes active once storage has it. An upload without progress for 15 minutes becomes failed:
  the instance that received it is gone, and no other can take over. One whose bytes storage refuses becomes failed at once.
  A file sent in parts is spared the 15 minutes: it waits for its sender until its key ends.
- A file removed while its upload is still running loses its object too, once the upload ends.
- An uploaded picture is stored without the place it was taken (GPS in EXIF and XMP), because anybody with a public file's
  address can open it. Pixels, size and orientation stay. Only an app with `upload.keepPhotoPlace: true` keeps the place.
  Videos and files the server fetched by URI are left as they are.
- There are always as many streams as metas.
- The rows of one upload (`addFiles`) are made in one transaction, and their storage streams start only after the commit. When
  one row fails, no stream starts.
- A file of the same origin is not made twice: the active one is used again.
- Removing a file removes its public data from storage too, once the removal is committed.
- `eraseUploadsOf` deletes every file one person uploaded, object and row, and answers how many are still stored. An upload in
  flight, or an object the storage did not delete, keeps its row, so calling it again finishes those. A file on another
  storage cannot be deleted from here: its removed row keeps the address alone, names nobody, and the log tells of it.
  `eraseSomeUploadsOf` does the same for the files named, and passes over any that somebody else uploaded
  (`listIdsOfOthers` tells which).
- Neither asks who still shows the file: `fieldsNaming` does, over the live rows of every model with a `File` field, one inside
  an embedded value included. A model of a module this server does not run cannot be asked and counts as one that names the
  file, unless its table is empty.
- Only a signed-in account (`Every`) may upload (`addFiles`).
- An upload by a user's session (`addFiles`, and `addFilesByTicket` with a ticket of theirs) records who made it in `uploader`,
  which no answer shows. It is empty for an administrator, a copy the server made and a file from before this rule. When a user
  puts a new file into their own `image` or `images`, this value proves the upload was theirs (`isUploadedBy`).
- Reading by id (`file`, `lightFile`) takes a signed-in account, and reading many ids at once (`fileListInIds`) an
  administrator. A document id can be guessed from its time, process and counter, and a read does not ask for the owner, so
  anybody could sweep candidate ids for another organization's file addresses. A file a public page shows (a logo, an avatar,
  an attachment of a published document) is resolved through that page's own record and does not pass this guard.
- A file is named `<id>-<random token>` in storage. A bucket serves anybody who knows a key, so an id alone must not make an
  address. The address of a file from before this rule can still be made from its id. Copying under the same id again
  (`fileId` of `addFileFromLocal`) uploads to a new key and then deletes the object of the old address; a failed deletion is
  only logged.
- An upload without a session (an agent working in a shell) needs a ticket a signed-in account got from `requestFileUpload`
  (`addFilesByTicket`). It expires after 10 minutes and is spent by the first upload. The server remembers only its hash and the
  directory set when it was issued, so the ticket decides where a file goes, not the upload.
- A file sent in parts (`startFileUpload`, then `addFilePart`) has its row, `uploading`, before the first byte. The key it
  gets is good for the parts of this one file, may come from anywhere without a session, and ends after `upload.keyHours`
  (24, at most 168) or when the session that asked for it is signed out. The row keeps only its hash. One account opens 60 a
  minute at most.
- A part may come twice and in any order, and is taken only in the exact size its place asks for. Parts lie in storage
  under `fileParts/`, by the hash of the key: they are not cleaned, so nothing public may lead to one. `failStaleUploads`
  fails a file whose key has ended with parts still missing, and deletes its parts. A part for a failed file is refused, also
  one that was on its way when the file failed, since a sender deletes its copy once all went well.
- The part that completes the file sets `joiningUntil`: from then on the file waits for its turn to be joined, also past the
  end of its key. A process joins one picture after another and three films at a time, and holds the one at hand for ten
  minutes; `failStaleUploads` takes over what no process holds. After five tries (`parts.tries`), 20 minutes to three hours
  apart, the file is failed.
- A file in parts takes up to `upload.maxFileBytes` (2 GB, at most 15), a picture the 100 MB of any upload: it is cleaned in
  memory.
- A file's size is read from the stream received. The size and mimetype a client names are not believed.
- An upload (`addFiles`, `addFilesByTicket`) takes up to `FileService.maxUploadBytes` (100 MB) per file. One file over it refuses
  the whole batch with `file.error.fileTooLarge` (413) before any row is made. Bun's `maxRequestBodySize` bounds the request
  body itself.
- The stored Content-Type stays only for image/* (but SVG), video/*, audio/* and application/pdf, and is
  `application/octet-stream` for the rest: object storage serves the stored type, and HTML or SVG could run as a script. The
  extension is made anew from that type. Files from inside the server (`addFileFromLocal`, those fetched by URI included) get
  their row's mimetype and extension by the same rule.
- The purpose and group of a storage path keep only letters, digits, `_` and `-`.
- When a fetch by URI or a JSON read fails, the log holds the URI's origin and the cause without the query, so no presigned
  token ends up in it.
- `readFileBuffer` answers a stored file whole and `readFileStream` as a stream from its first byte to its last, for one too
  large to hold in memory. A caller who leaves the stream ends the download. An address that is not of this storage is
  followed only over http and https, for ten minutes at most.
- A remote URI is fetched through `UntrustedFetch` only: http and https, no private or loopback address, a bound on size and
  time.

## Workflow
- An upload reports its progress, and once it succeeds the address, the picture's summary and the size are settled.
- uploading -> active | failed
