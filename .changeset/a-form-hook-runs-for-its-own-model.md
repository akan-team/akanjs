---
"akanjs": patch
---

`_postSet<Field>` runs for its own store's form alone. Every store's actions share one set of names, so with
`_postSetTitle` on `PostStore`, `setTitleOnMemo` ran it too, with the memo's title; and of two stores declaring the hook,
only the one registered last ran, for both forms. An autosave kept in such a hook saved the wrong model, or none.
