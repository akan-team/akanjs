---
"akanjs": patch
---

A date field on a page the server has drawn keeps to its `min` and `max` by the visitor's clock. Where the server was in another time zone, the limits stayed those of the server's: the calendar greyed out the last day one could choose, or offered one more at the start and refused it once it was picked, and React reported an error on the page. So did `DatePicker.RangePicker`, whose two dates limit each other. An app that sets `i18n.timeZone` never had it.
