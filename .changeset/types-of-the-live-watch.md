---
"akanjs": patch
---

`st.do.watchLive<Model><Suffix>(args | null)` is in the types. A component that draws a `.live()` slice's list itself,
without `Load.Units`, calls it with the list's arguments when it mounts and with `null` when it leaves.

API-compatible: the action was there already; only its type is new.
