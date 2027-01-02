---
"akanjs": patch
---

`Data.TableList`, `Data.CardList` and `Data.Item` show an enum by the label its dictionary gives it, whatever the field is called, and a field of several values shows each. Only a field with "status" or "role" in its name did; a person read `workshop` in the list and "Workshop" in the form beside it. The choices of `Data.QueryMaker` are labelled the same way. What the CSV and JSON exports write stays the stored value.

API-compatible: the query field of the filter takes one more, optional prop.
