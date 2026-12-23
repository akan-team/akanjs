---
"akanjs": patch
---

An open menu stays on its trigger. A `Dropdown`, `Select`, `DatePicker`, `Popconfirm` or `Tooltip` was placed again only
when the page scrolled, the window changed size or the panel itself did. A row arriving above it, as a live list adds,
left the menu beside another row. It now follows its trigger whenever the page moves or resizes it. A panel also counts
the on-screen keyboard as covered, so a searchable `Select` low on a phone's screen opens its options above the field.
