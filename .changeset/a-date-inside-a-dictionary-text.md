---
"akanjs": patch
"@akanjs/devkit": patch
---

A dictionary text can hold a date: `"Due {at, date, short}"`, filled by `l("task.due", { at: task.dueAt })`. `short`, `medium` and `long` are written the way the text's language does, and a dayjs format such as `{at, date, M월 D일}` your own way. The server and the browser write the same words.

It needs an app that sets `i18n.timeZone`, which says whose day it is. In an app without one the placeholder stays as it is written, as before, and `akan sync` names it. `akan sync` also names a format it cannot write, such as `yyyy`.

API-compatible: `l(…)` takes a `Date` or a dayjs value beside a text and a number, and `akanjs/common` gains the type `TextData`.
