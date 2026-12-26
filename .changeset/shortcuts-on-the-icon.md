---
"akanjs": patch
---

A long press on an app's icon, or a right click on a computer, offers screens of the app. `native.shortcuts` in
`akan.config.ts` lists them, each with a title, a picture and a route; a page adds its own, such as recent chats, with
`shortcuts.set()` from `akanjs/client/native/shortcuts`. A chosen one opens as a deep link does, and the page's own go
when the person signs out.

On iPhone and Android it is the icon's menu, on a Mac the Dock's, on Windows the taskbar's and on Linux the launcher's.
With `phrases`, an iPhone also offers an entry in Siri, Spotlight and the Shortcuts app.

A phone shows about four. The Mac shows them while the app runs, Windows after its first start. On Linux the page cannot
add any, and an `.msix` has none. An installed web app lists its own as `shortcuts` in its manifest. An app that is
already in a store needs a new build.

It ran on the iPhone simulator, an Android emulator and a Mac, not on a real phone yet, and not on Windows or a Linux
desktop. The simulator does not open a spoken phrase or a Spotlight entry, so those two are untried.

API-compatible: `shortcuts` in the native config and `akanjs/client/native/shortcuts` are new, and an app that lists
none is built as before.
