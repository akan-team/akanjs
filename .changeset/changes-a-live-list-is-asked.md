---
"akanjs": patch
---

On a model that is written thousands of times within minutes, a page that opens a live list is answered as fast as on a quiet one. A server keeps the last 4,096 changes of each model to tell whether the rows a page has read are still current. A page that was read longer ago than those reach reads its list once more, as it did before when the changes took too much memory.
