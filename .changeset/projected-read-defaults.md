---
"akanjs": patch
---

Fixed a stored document that lacks a field reading `null` where the field declares a default. It happened to `field(String, { default: "" })`, to an optional array and to any other nullable field with a default, whenever the read named its fields: through `select`, or on every read of a model with a `field.secret`. Adding a first `field.secret` to a model therefore turned `""` into `null` in the rows written before the field existed. Such a read now fills the declared default, as a full read does; a stored `null` stays `null`.
