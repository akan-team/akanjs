---
"akanjs": patch
---

A table that cannot be prepared at boot, such as one whose rows break a new unique index, is reported once: by the
failed start that names the model. It came a second time as an unhandled rejection with a stack, which an app that sets
`AKAN_FATAL_UNHANDLED_REJECTION` or an error reporter took for a separate fault.
