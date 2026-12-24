---
"akanjs": patch
---

A CSR app on a slow phone no longer asks for everything twice at its start. The page sends the last start's reads before
its bundle has run, and dropped the answers ten seconds later: a phone that took longer than that to run the bundle threw
them all away and sent the same requests again. The ten seconds now count from the end of the start.
