---
"@akanjs/native": patch
---

On macOS and Linux the print dialog of `print.open` closes when the page takes the call back with its `signal`, or goes
to another page, as it does on phones. It stayed open, and its Print button then printed the whole page and not the
element. A PDF's dialog on Windows still stays open.
