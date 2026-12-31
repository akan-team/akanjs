---
"@akanjs/cli": patch
---

Commands that edit a module's files, such as `akan add-field`, may run at the same time. Of several fields a coding agent added to one module side by side, only some stayed in the files, while each command reported that it had passed. Each now waits for the one before it, and so do the workflows applied over `akan mcp`.
