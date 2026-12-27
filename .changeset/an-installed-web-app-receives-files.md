---
"akanjs": patch
"@akanjs/native": patch
---

An installed web app takes files from the share sheet: `shareTarget("/incoming", { files: ["image/*"], maxFiles: 5 })`
in the root layout's manifest. The browser keeps them and `useIncoming()` lists them beside shared text and links; they
never reach the server. The page registers a small service worker for the one path the share is posted to, and only
where the app is installed, so a worker the app has for `/`, such as the one for push, goes on as it was. Without that
worker the server sends the share on to the page and stores nothing.

API-compatible: `shareTarget(page)` writes the same manifest as before; its second argument is new.
