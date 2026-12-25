---
"@akanjs/native": patch
---

A page that listens to a native event and then makes the call that causes it always hears of it. `listen()` reached the
shell after the call that followed it, so an event that came quickly was lost, as `change` of `screen-orientation` right
after `lock()`.
