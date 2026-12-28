---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

Every page a server draws loads 4.3 to 6.5 kB less JavaScript, compressed. The plainest page of this repository's `minimal`
app goes from 234.4 to 229.3 kB and its largest from 265.7 to 260.7 kB, where 4.0.1 had 219.8 and 251.1 kB and 4.0.3
had 233.8 and 264.8 kB; the docs site's middle page goes from 268.7 to 263.0 kB. A page no longer loads a second copy of
some of the framework's own files, also under `akan start`, nor the code that only a server or the app shell runs. An
app's code stays as it is.
