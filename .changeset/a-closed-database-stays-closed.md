---
"akanjs": patch
---

A SQLite database that was closed stays closed. In development and in tests the check of each query's plan goes on after
the query, and one that came after the close opened the file again and left it open. Windows then refused to delete or
move the folder, which made a test that cleans up after its server fail now and then with `EBUSY`.
