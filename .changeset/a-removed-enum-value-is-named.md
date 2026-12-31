---
"@akanjs/devkit": patch
"@akanjs/cli": patch
"@akanjs/language": patch
---

`akan verify` warns when a stored enum loses or renames a value and the change carries no migration, as it does for a renamed field. It said nothing, and a row that still held the old value showed its raw key on the screen and refused every edit.
