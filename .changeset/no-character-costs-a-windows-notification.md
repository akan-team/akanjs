---
"@akanjs/native": patch
---

A notification of a Windows app shows whatever characters its text holds. Two that are no text (`U+FFFE` and `U+FFFF`),
left by a badly read file for example, used to keep the whole notification from showing. They are left out now, as control
characters already were.

API-compatible: no name or option changed.
