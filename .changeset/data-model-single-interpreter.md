---
"akanjs": minor
---

`type: "email"` on a field now accepts every address with one `@`, a dotted domain and no whitespace, so
`user+tag@example.com` and `me@studio.photography` pass. The first release of the enforced field options checked the
preset with `isEmail` (`akanjs/common`), which refuses a `+` in the local part and a top-level domain over 8 letters;
`isEmail` itself is unchanged. Nothing to do when upgrading.

The shared admin module's `setAdminPassword` refuses a password shorter than the `minlength: 8` on
`AdminObject.password` with `admin.error.passwordTooShort`. The option was declared but the endpoint takes the
password as a plain `String` argument, which the field options do not reach. The root admin password read from env at
boot is not checked. A script or test that sets a shorter admin password has to use a longer one.
