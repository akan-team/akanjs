---
"akanjs": patch
---

The sqlite plugin refuses a statement that does not begin with a word (`NOT_ALLOWED`, "sql must begin with a word"). White space, comments and empty statements before the word are fine. `VACUUM` takes no name but `main` and `temp`.
