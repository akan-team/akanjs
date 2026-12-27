---
"akanjs": patch
---

A slice's new form begins with the `default` its own `init` was given.

- `init<Model><Suffix>(…, { default })` also writes `default<Model><Suffix>`, which a form opened from that slice and the form after a save read. Until now it wrote `default<Model>` alone, so such a form never showed the values.
- A form opened with no slice name goes on beginning with these values, as before.
- An `init` of a named slice that gives no `default` clears what that slice was given, and what a named slice gave `default<Model>`. It no longer clears what `init<Model>` or `setDefault` gave.
