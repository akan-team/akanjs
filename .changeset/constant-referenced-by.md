---
"akanjs": patch
---

`ConstantRegistry.referencedBy(refName)` lists the stored fields that point at a database model, including those inside embedded scalars by their path.

API-compatible: it only adds a static method and the `ConstantReference` type, so existing code keeps compiling.
