---
"akanjs": patch
---

A form that a browser fills in again by itself is known to the page. After a reload in Firefox the fields showed what had been typed before while the app took them for empty, so a person looked at a filled-in form, sent it, and it arrived without those values or was refused as incomplete. Chrome did the same with ticks and selects on the way back to a page it had to load again. What the browser puts back now reaches the page's `onChange`, as typing does. A file is left out, so that no upload starts twice.

Firefox also switched on a button the page had drawn disabled, if it had been on before the reload. It now stays as the page draws it.

API-compatible: no name or option changed. An `onChange` can be called right after a page came to life, with the value its field shows.
