---
"akanjs": patch
---

Builds drop framework code a bundle never calls: the RSC worker no longer carries the fetch client or the client router, the server no longer carries the gateway proxy, and a CSR build leaves out the UI components and lazy chunks its pages never name. Nothing to change when upgrading.
