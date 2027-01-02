---
"@akanjs/devkit": patch
---

The rules that `akan agent install` writes for an agent name a secret field as it is declared, `field.secret(String)`. They wrote it as a call on the field, which does not exist.
