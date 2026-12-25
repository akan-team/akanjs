---
"@akanjs/devkit": patch
---

A member that an object takes from a barrel (`import { Sparkline } from "@libs/util/ui"` in the file that makes the
object) brings its own file to the page that names it, not the whole barrel with every component of that library.
