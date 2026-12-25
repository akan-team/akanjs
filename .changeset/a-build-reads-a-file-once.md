---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan build` reads and parses a client file once for all the bundles it makes of the client. It bundles the client
several times to measure which files make each page smallest, and every bundle read each file and planned the pages from
the start. A bundle that made pages larger was followed by one more, only to bring the one before it back. The texts of
a dictionary are measured once as well, where they were written out again for each way of dividing them. The pages keep
the files they had. An app with 120 modules and 300 pages has its route artifacts in 19 seconds where it took 46.
