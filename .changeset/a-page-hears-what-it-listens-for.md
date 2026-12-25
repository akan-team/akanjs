---
"@akanjs/native": patch
---

`listen()` of a native event now goes to the shell before the calls a page makes after it. It went out after them, so an
event that such a call caused at once could be lost, as `change` of `screen-orientation` right after `lock()`. The same
holds when the page before, or a listener with `once: true`, has only just stopped listening to that event.
