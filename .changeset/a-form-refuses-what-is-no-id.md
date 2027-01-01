---
"akanjs": patch
---

`fill<Model>Form` answers the in-page assistant when it sends a value that is no id for an `ID` field, such as a customer's name: the call says that the field takes the id of a record, and the form stays as it was. The value was written into the form as it came, the assistant was told that it had worked, and only the save was refused. A field's own `set<Field>On<Model>` answers the same.
