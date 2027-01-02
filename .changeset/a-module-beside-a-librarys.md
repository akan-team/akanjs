---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan create-module user <app>` extends the `user` of a library the app uses. It wrote a model of its own before, which `akan verify` refused, as an app and its library cannot hold two models of one name.

- The new module holds what an extension needs, each file with the library's part spread in, and the guards of the library's slice written out. Where they cannot be copied, every guard starts as `None`.
- The `create-module` workflow plans and applies the same.
- A name that a library you use gives to a service or a scalar is refused, and so is one that differs from its model only in capitals. `akan create-service security` wrote an empty service in the place of the library's, and `akan verify` passed.
- `akan create-service`, `akan create-scalar` and `add-field` name the way on when the name belongs to a library.
