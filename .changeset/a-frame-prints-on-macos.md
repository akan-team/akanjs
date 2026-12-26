---
"@akanjs/native": patch
---

On macOS, `print()` called in a frame inside the page opens the print sheet with that frame's document alone. WebKit
ignored it before, so a document shown in an iframe could not be printed.

A window whose capabilities deny `core:print`, an app nobody attends (`desktop.recovery: "reload"`) and an external view
still open no print sheet.
