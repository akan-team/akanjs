---
"akanjs": patch
---

In `libs/shared`, a picture a person uploads no longer says where it was taken. Phones write the coordinates into the
file, a `File` is stored as it came, and anyone who has its address could read them: a photo taken at home gave the home
away. `addFiles` now blanks the place in JPEG, HEIC, WebP, AVIF and PNG files. Pixels, size and orientation stay.

This changes the default. An app that reads the place from stored pictures sets `upload: { keepPhotoPlace: true }`.
Pictures stored before are left as they are: `blankPhotoPlace(buffer)` of `@libs/util/srvkit` cleans one. A video keeps
its place, and so does a private file.

An upload whose `metas` cannot be read is answered with `file.error.fileStreamsAndMetasMismatch` (400) instead of a 500.

API-compatible: `withoutPhotoPlace` and `blankPhotoPlace` are new in `@libs/util/srvkit`.
