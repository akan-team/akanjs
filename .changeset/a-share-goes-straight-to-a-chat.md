---
"@akanjs/native": patch
"akanjs": patch
---

Android's share sheet can show chats or people of your app above the apps:
`incoming.setTargets({ targets: [{ id, title, icon }] })` from `akanjs/client/native/incoming` names them, and the one
tapped arrives as `target` of the item `useIncoming()` lists. The list lasts until the person signs out; one they pinned
in the sheet then loses its name and its picture and leaves the sheet. A target counts only while it is offered and only
for the person it was offered to, so check it on the server as any other input. An app needs `share` under
`native.incoming`, and the other platforms answer `isSupported("setTargets")` with false.

API-compatible: `setTargets` and `target` are new. An app that is installed already goes on taking web updates.
