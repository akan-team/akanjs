---
"akanjs": patch
---

`native.incoming` puts an app into the iPhone's share sheet too. A share extension saves text, links and files on the
device, files without reading them into memory, and says that they are saved; the page shows them when the app is opened
next, or from a notification where the app may post one. A device build needs the App ID `<bundle id>.share` with the
app's App Group and a profile of its own. `native.appGroup` names that group for the share sheet and for widgets;
without it both use `widgets.appGroup` or `group.<bundle id>` as before.

API-compatible: `native.appGroup` is new; `widgets.appGroup` goes on working.
