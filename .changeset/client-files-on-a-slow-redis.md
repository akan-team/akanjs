---
"akanjs": patch
---

Three faults of the client files that servers of two versions share through the cache:

- On a slow line to Redis a server sent sixteen files at once. Where they took longer than the three seconds a call waits,
  Redis was taken for away: everything else that asked it was refused for a moment, and the files did not arrive. It
  now sends 256 KB at a time, so other calls get their turn.
- A Redis short of memory may let go of the files and keep their names. It could take a server 50 minutes to put its
  own back. It now looks for a few of them every ten, and puts all back where one is gone.
- The warning about a build too large to share says how large it is, how much is kept, and what to do meanwhile.
