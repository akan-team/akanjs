---
"@akanjs/devkit": patch
---

The first edit after `akan start` shows sooner in a large app, and starting one takes far less memory. The build that prepares each module for hot updates bundled the app once for every client file only to read its imports, and read every signal again for each layer of modules. It now does each once: in an app of 5,700 client modules that build went from 32 s and 9.4 GB of memory to 19 s and 1.3 GB.
