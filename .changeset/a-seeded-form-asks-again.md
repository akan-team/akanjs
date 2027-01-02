---
"akanjs": patch
---

On a page a server draws, the second new form asks a default function of its model again, also where the page or a button gave the first form some values. With `Load.Edit` for a new record, or `Model.New` with `setDefault`, a form that was emptied or saved for the next one kept what the function had returned for the one before: the same token, the same number.
