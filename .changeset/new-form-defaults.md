---
"akanjs": patch
---

Each new form asks a `default` function of its model again.

- `new<Model>()`, `reset<Model>()` and the blank form after `create<Model>InForm()` and `update<Model>InForm()` run a `default` function again, also one inside an embedded value. Until now `default: () => dayjs()` or a random id was worked out once, as the page loaded, so today's form could show yesterday's date and every record made in one tab could carry the same id. A default the app gave, with `init<Model>(…, { default })` or `setDefault`, stays as given.
- `Model.New`, `Model.NewWrapper` and `Load.Edit` show the dates that `partial` and `edit` name. They showed the model's own default instead.
- A form these open also begins with the values `init<Model>(…, { default })` gave, where `partial` or `edit` names none. Until now only the dates among them arrived.
- `Model.getDefault()` answers its own arrays, embedded values and function results on each call. Until now a change to one result's array reached the next, and a function ran only the first time.

API-compatible: `NewOption` has one more optional field, and everything else keeps its declaration.
