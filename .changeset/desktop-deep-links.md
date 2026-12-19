---
"akanjs": patch
---

A desktop app opens its deep links itself, as an iOS or Android one does: the link goes to the most recently focused app window, which shows, un-minimizes and focuses itself, while a companion (`auxiliary`) window leaves links alone. An app that listened to `urlOpen` on desktop for this should drop that listener, or each link opens twice.
