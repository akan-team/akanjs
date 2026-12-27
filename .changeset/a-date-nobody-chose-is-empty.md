---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A new form no longer shows a required date nobody chose as 12/31/1969, and no longer saves it like that. `Field.Date`,
`Field.DateRange`, `DatePicker` and its range and time start empty, and their calendar opens at today. While a form
shows such a field, a date inside a value object included, the button of `Model.New` and `Model.Edit` stays grey until
a date is chosen, as it does for an empty text, and `create<Model>InForm` sends nothing. Safari writes today in grey
into an empty date field, so it shows "Please select a date." there instead.

The form holds the value it held, `unsetDate` of `akanjs/constant`: `form.dueAt.isSame(unsetDate)`. An agent reads it as
`null`, and is told which date is missing when it submits.

A form that shows no field for the date sends it as before. In development the browser's console names it once,
`visitForm.at is a required date nobody chose`, and `akan verify` warns of it with `akan.form.unchosen-date` where no
form shows it and no code sets it. Give the date a default, show a field for it, or declare it `.optional()`: a later
version keeps such a form back. A row stored with that date earlier opens with an empty field and asks for one.

API-compatible: `unsetDate` was internal and held the year 0, which no form ever did; it is the date a form starts with.
