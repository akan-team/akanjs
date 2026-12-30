---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan add-field` and `akan add-enum-field` say why a module cannot take the field, as their workflows do: that the name
is a scalar, a service module or a model of a library, or that no such module exists, with the modules there are. The
commands said only `Constant source file was not found`.
