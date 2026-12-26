---
"@akanjs/devkit": patch
"@akanjs/cli": patch
"akanjs": patch
---

A service method that uploads several files passes `akan verify`. `akan.service.call-in-loop` counted what the handlers of
`uploadDataFromStream` write, though they run when a file has arrived, after the method has answered.

- What a handler writes is no call per item: `onDone: async () => …`, any other name with `on`, and `updateProgress`,
  `uploadSuccess` and `uploadFail` of the storage.
- A row written for each item still counts. Write the rows in one `create<Model>Many`, then start the uploads.
- So does a function under another name, as in `retry({ run: async () => … })`, which the call may run at once.

`addFiles` of `libs/shared` was the library's one exception, so its `akan.baseline.json` is gone.
