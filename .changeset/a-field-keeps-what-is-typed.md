---
"akanjs": patch
---

A number, a date and a choice made with the keyboard are saved as they were made. Two of these stored another value than
the one typed, with nothing on the screen to say so.

- `Field.Number` and `Input.Number` hold the number their text says. `-5` was saved as 5, `1,000` as 1, `12ab` as 12,
  and Enter over `max` showed the bound while the form kept the number typed. The text now stays as typed until the
  person leaves the field or presses Enter. `1,000`, `1.234,56`, `1 234` and full-width digits are read, a decimal comma
  too where the page's language or the browser writes one, and a page in such a language shows `1,5` instead of `1.5`. A
  text that is no number holds `NaN` and says "Value is not valid". Emptied, a `nullable` field hands over `null`; it
  was `NaN`, and Enter in an empty field wrote 0.
- `Field.Date`, `Field.DateRange` and `DatePicker` take a date typed with the keyboard. A year typed as 2027 was saved as
  1907, or emptied the field, and clearing the month to type it again emptied all of it. A date outside `min` and `max`
  is refused when typed, as it was in the calendar. A `nullable` `Field.Date` can be emptied and hands over `null`, where
  it handed over an invalid date the form could not be saved with. `DatePicker` and `DatePicker.RangePicker` hand over
  the `null` their types always had.
- `defaultValue` of `DatePicker` is sent once, when the picker first has it and holds no date. Written inline, as
  `defaultValue={dayjs()}`, it rendered without end and undid every pick.
- `Select` opens at the value it holds and brings it into view, so Enter or Space pressed twice changes nothing; it
  picked the first option, or cleared a `nullable` one. Letters typed go to the option they begin. `onChange` is not
  called for the option already chosen.
- A closed `Select` keeps no options in the page: 20 of them with 250 options each held 40,000 elements and now hold 200.
  A test that reads the options opens the list first.
- `isEmail`, and with it `Field.Email`, goes by the rule an `email` field is saved by: `first+tag@gmail.com`,
  `o'brien@example.com` and `x@example.photography` pass. `<>(),;:`, quotes and brackets are refused, since a mail header
  reads them as another address.
- `isPhoneNumber`, and with it `Field.Phone`, takes `+` with a country's code and up to 15 digits in all, spaces, dots,
  dashes and parentheses between them or not, beside a Korean number with its dashes: 010 and the like as before, and
  now 02 and 050x too. `formatPhone` writes the dashes of these two where they belong: `0212345678` becomes
  `02-1234-5678`, no longer `021-234-5678`, and a `0507` number typed key by key ends as `0507-1234-5678`. An app that
  finds records by the stored text may hold Seoul numbers in the former spelling. An app that means Korean numbers alone
  says so in `validate`. While a deploy is under way, a server still on the old version refuses another country's number
  where the model checks it with `isPhoneNumber`.
- `Field.Phone` takes 24 characters, not 13, and `Field.Password` 128, not 20. Both follow `maxlength`.
- `Field.Text`, `TextArea`, `Email`, `Phone`, `Password` and `Number` take `autoComplete`, `name`, `inputMode` and
  `enterKeyHint`, and `Field.Date` the first two. `Email` and `Phone` say what they are filled in with, and `Phone` opens
  the phone keypad. A `Number` with a `min` of 0 or more opens the number keypad; without one it does not, since an
  iPhone's keypad has no minus. A press on the label of these fields goes to the control.
- The help behind a field's "?" opens and closes at a tap. On an iPhone nothing happened.
- The messages under a field name a bound that is allowed: "At least 2 characters", "Must be 0 or more". An empty list of
  a `Select` says "No options".
- `ToggleSelect.Multi` keeps the order of its items when they are plain strings or numbers.

API-compatible: `Field.*` props gain the optional `autoComplete`, `name`, `inputMode` and `enterKeyHint`; the functions
keep their names and arguments.
