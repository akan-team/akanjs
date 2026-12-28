---
"akanjs": patch
---

On SQLite, the `QueryPlan` warning of a local dev run tells of a filter that is read by the rows that leave a field
empty, though the other field it asks for has an index of its own, as `q.all({ owner: id }, q.empty("parent"))` where
most rows have no `parent`. It names the condition that ends this, `where: { parent: q.ne(null) }` on the index of that
field. Take it only if no query looks for the rows without one: an index with this condition no longer finds them.

You hear of a read that passes 1,000 such rows or more, and at least four times as many as the other field leads to. A
page that is full before that is not mentioned, nor is a field that a named sort begins with or a cascade reads by: its
index is made for you and stays whole.

API-compatible: `StatementPlanner` has three more optional methods.
