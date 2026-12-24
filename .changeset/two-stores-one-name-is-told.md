---
"akanjs": patch
---

Two stores that declare an action or a state of one name are told of in development: `refresh is an action of both
postStore and memoStore, and only memoStore's is used`. Every store of an app merges into one set of names, so the store
merged last took the name silently, a private helper's too, and the other store's own calls ran the wrong method.
