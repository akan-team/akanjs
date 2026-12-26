---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan verify` warns, in a method you changed, of a plain `save()` that can replace what another request saved since the row was read. It names three kinds: a field that is checked and then written, such as a status step or a refund meant to happen once; a value made from the old one, such as a stock count; and a row that was read before an adapter or `fetch` was waited for, also with no check at all. The line gives the call to write instead, with your own names: `change<Model>` for one row, `this.transaction` for more, and the network call always first.

It stays quiet where the source shows that nothing is lost: a check of a field that no code empties, a step that writes the only value it refuses, a row taken first by a conditional `updateOne`, one live row kept by a unique index, and a value the caller gave. `akan quality scan` lists every such save of the workspace as `akan.save.lost-write`. Both only warn, so no check that passed fails by this update.
