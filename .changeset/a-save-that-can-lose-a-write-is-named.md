---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan verify` warns of a plain `save()` that can lose a write, in a method you changed: one after a document method that checks a field before it writes it, or that makes a field's new value from its old one, such as a status step or a stock count. When two requests run it at once, one of the two is lost. The line gives the `change<Model>` call to write instead, with your own names. `akan quality scan` lists every such save of the workspace as `akan.save.lost-write`. Both only warn, so no check that passed fails by this update.
