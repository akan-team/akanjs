---
"akanjs": patch
"@akanjs/native": patch
---

A photo or a file chosen while Android had ended the app reaches the page.

- Android ends an app behind the camera on a phone short of memory, and the photo was dropped when it came. It is kept now
  and handed out once: to the page the app opens at again, when that page has one camera, and to the person who took it.
- `useCamera()` of `akanjs/webkit` has it as `restored`, which is `{ call, photos }`, and `Upload.Image` puts it in its field
  without a change. Of the hooks of `akanjs/client/native`, `useCamera()` has it as `photo` and `useFilePicker()` as
  `restored`, which is `{ method, files }`.
- With more than one camera on a page, or one in a modal, name each: `useCamera({ restoreKey: "cover" })`,
  `<Upload.Image restoreKey="cover">`, or the same prop on `Field.Img` and `Field.Imgs`. A named photo is kept for an hour
  and goes to the first page that asks for the name, so put the id of what is edited in it: `cover:${post.id}`.
- Without the hooks: `camera.takePhoto({ restoreKey })`, then `camera.takeRestored({ restoreKey })` on the page that would
  show it. `filePicker.takeRestored` does the same for `pickFiles` and `pickDirectory`.
- iOS and desktop end the dialog with the app, so there is nothing to keep: `isSupported("takeRestored")` is false.

This changes the Android shell, so it reaches phones with the next store build. Installed apps go on taking web updates and
drop the photo as before.

API-compatible: `useCamera` takes one more option and returns one more value.
