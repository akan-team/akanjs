---
"akanjs": patch
---

A native dev session that watches the app's folder itself goes by the files, and no longer by what the system reports of
them. What is saved while its first build runs is built afterwards, a save is seen within about two seconds on a Mac
whose reports run late, and a file saved just before the start builds nothing twice. `akan start` is as before.
