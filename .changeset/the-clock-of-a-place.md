---
"akanjs": patch
---

- **A date field can follow the clock of a place.** `Field.Date`, `Field.DateRange`, `DatePicker`, `DatePicker.RangePicker` and `DatePicker.TimePicker` take `timeZone`, as `Time` does: what they show and what somebody picks, `min`, `max` and `disabledDate` are then of that place, wherever the person sits. Someone in Seoul who moved a booking in Berlin had to work out the hours by hand. `RecentTime` takes it too. Without it, each shows and takes the app's `i18n.timeZone`, or else the visitor's clock, as before.
- **`TimeZone` names the moment of a time on a day there**: `TimeZone.of("Europe/Berlin").at("2027-03-28", "09:00")`. A time the clocks skip moves on by the gap, and of a time they show twice it is the first, as JavaScript's `Date` has it.
- **`RecentTime` counts days right where the clocks change at midnight**, as in Cairo, Beirut and Havana. Around such a change it said "now" for yesterday, and other days came out one too few.

API-compatible: the date components and `RecentTime` gain an optional `timeZone`, `TimeZone` the method `at`, and `TimeZoneError` the code `invalidTime`.
