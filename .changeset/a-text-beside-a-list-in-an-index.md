---
"akanjs": patch
---

On Postgres, a model with an index over a list field and a text field, `.index({ members: 1, title: 1 })`, takes a write
that gives a document its first `title` or takes it away. Such a write failed with `could not determine which collation to
use for string comparison`, among the first ones of each connection, so it came and went with a restart. A database that
has such an index is mended at the next start of the app.

API-compatible: no declaration changes.
