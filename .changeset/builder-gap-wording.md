---
"@akanjs/devkit": patch
---

fix(devkit): the builder-gap line says the backend restarts, not that it keeps running old code

When files changed while the dev builder was suspended or being replaced, `akan start` logged "N backend file(s)
changed while the builder was away; the backend is running the old ones", although the backend restarts on those files
right after. It now ends "restarting the backend to load them".
