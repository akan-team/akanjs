---
"akanjs": patch
---

A searchable `Select` keeps its filtered options and the highlighted one when its parent renders again. With `options`
written inline, any render of the parent showed every option again while the search text stayed in the field.
