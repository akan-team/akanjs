---
"@akanjs/devkit": patch
---

The rule for the hooks of an app says what one that asks a person, as for a photo or a code, answers when nothing was chosen:
`null`. `getPhoto()` and `pickImage()` of `useCamera` in `akanjs/webkit` keep their `undefined`.
