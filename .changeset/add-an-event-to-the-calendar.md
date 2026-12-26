---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/devkit": patch
---

API-compatible: `akanjs/client/native/calendar` is new.

An app can add an event to the user's calendar without asking for the calendar. Name `calendar` in `native.plugins` and
call `calendar.addEvent({ title, start, end, allDay, location, notes, alertMinutes })`: it opens the calendar's own form
with everything filled in on iOS and Android, and an `.ics` file on desktops and in browsers. The user saves it.

Only iOS tells whether the user did, with `saved` or `cancelled`. Everywhere else the result is `unknown`, so do not
write "added" there. An app gets the plugin only by naming it, so nothing changes for the others.
