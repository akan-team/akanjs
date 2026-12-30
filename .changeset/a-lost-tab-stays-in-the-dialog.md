---
"akanjs": patch
---

Tab stays in an open dialog after the row it was on is removed. Once the focused control of a `Modal`, `BottomSheet`, `Popconfirm` or drawer went, as when the last row of a list in it is removed, the next Tab went to the page under the dialog. It now goes on from the place of what is gone, and round inside. A `Popconfirm` that goes together with its row hands the focus to the dialog the row was in.
