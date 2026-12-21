---
"@akanjs/devkit": patch
---

The lint preset lets empty `case` labels share the next body across a comment or a blank line, as Biome did: `no-fallthrough` runs with `allowEmptyCase`, so a comment between two empty cases no longer needs a `falls through` marker or a disable line.
