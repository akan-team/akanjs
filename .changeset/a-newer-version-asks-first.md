---
"akanjs": patch
"@akanjs/devkit": patch
---

A page that is open over a deploy no longer reloads over what somebody typed. Where a filled-in field or a changed form
would be lost, it stays and shows a toast with a button that loads the new version. With nothing typed it reloads by itself,
as before. The same holds for a part whose file was first lost with the line and is gone once the server answers again, and
its place then says that it could not be loaded.

A page that waits more than five seconds for one of its parts says that the line is slow or lost. The toast goes once the
part is in.

A link to a page whose file is gone leaves the page before it on screen until the new one is there. It was emptied for a
moment before. The same question is put where a link leads to a page that fails, in words of its own: "This page could not be
loaded."

A toast shown with `duration: 0` has an opaque ground now: it stays until it is closed, and the page showed through it.

`rootLayout().notices({ newVersion, lineLost })` changes these toasts: `newVersion` is `"whenTyped"` (default), `"always"` or
`"never"`, and `lineLost: false` switches the one about the line off. An app that draws its own toasts knows them by their
keys, `base.newVersion`, `base.pageLoadFailed` and `base.lineLost`. The first load of a page grows by about 0.5 KB compressed.

API-compatible: `.notices()` and the type `PageNotices` are new, and nothing was removed.
