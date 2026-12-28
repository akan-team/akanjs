---
"akanjs": patch
---

On SQLite, a filter that asks for one value and for an empty field, as `q.all({ room: id }, q.empty("parent"))`, is read
and counted as in 4.0.3. The release candidates of 4.0.4 up to rc.7 read it through the index of the value. That was
faster for most lists and slower for some: for a value with far more rows than the others, as the busiest of many rooms,
and where the index of the value does not begin with `removedAt` and another one does. It comes back in a later version
that sets a bound on both. A database a release candidate counted opens as any other.

API-compatible: every declaration of `akanjs/service` is that of 4.0.3 again; what goes were optional parts of release
candidates.
