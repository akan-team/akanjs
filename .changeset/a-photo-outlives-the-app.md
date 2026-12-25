---
"akanjs": patch
"@akanjs/native": patch
---

A photo or a file chosen while Android had ended the app reaches the page.

- Android ends an app behind the camera on a phone short of memory, and the photo was dropped when it came. The photo of a
  named field is kept now and handed out once, for an hour, to the field with that name and to the person who took it.
- **Name each field that should get its photo back**, with the id of what is edited in the name:
  ``<Upload.Image restoreKey={`cover:${post.id}`}>``, or the same prop on `Field.Img` and `Field.Imgs`, which then fill
  themselves. Without a name, or with one that two fields on the page share, the photo is dropped as before: a page that
  shows its fields by step opens again on the first one and cannot know which one asked.
- `useCamera({ restoreKey })` of `akanjs/webkit` has it as `restored`, which is `{ call, photos }`. Of the hooks of
  `akanjs/client/native`, `useCamera({ restoreKey })` has it as `photo` and `useFilePicker({ restoreKey })` as `restored`,
  which is `{ method, files }`.
- Without the hooks: `camera.takePhoto({ restoreKey })`, then `camera.takeRestored({ restoreKey })` on the page that would
  show it. `filePicker.takeRestored` does the same for `pickFiles` and `pickDirectory`.
- iOS and desktop end the dialog with the app, so there is nothing to keep: `isSupported("takeRestored")` is false.

This changes the Android shell, so it reaches phones with the next store build. Installed apps go on taking web updates and
drop the photo as before.

API-compatible: `useCamera` takes one more option and returns one more value.
