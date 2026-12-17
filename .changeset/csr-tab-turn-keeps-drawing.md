---
"akanjs": patch
---

Tabs turned quickly in a CSR app keep drawing. A cache route's page drawn ahead and passed over for another tab before it was shown now stays mounted, so the work it started goes on and a tap back finds it drawn, instead of being unmounted and started again from nothing. A guard no longer reads a move it did not make as a refusal while the router stays on or heads back to the guarded entry: a kept layout asked again (after `router.refresh()`) while a tab was tapped had drawn nothing, and every tab under it went blank. A page whose guards, asked again, find the visitor already on another page keeps what it drew instead of blanking. A refusal by `router.redirect`, or by a move that leaves the entry, still ends the chain.
