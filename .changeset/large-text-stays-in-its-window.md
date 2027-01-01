---
"akanjs": patch
---

**With text at 200 %, a dialog's words stay inside it.** On a phone, the save button of `Model.New` and `Model.Edit` and the buttons of `Model.ViewEditModal` lost the end of their words at the window's edge; they now wrap. The question of `Popconfirm` is never wider than the screen, the list of `Select` never taller, and a long word in a person's message of `Agent.Chat` breaks instead of running out of its bubble. Nothing changes where the words fit.
