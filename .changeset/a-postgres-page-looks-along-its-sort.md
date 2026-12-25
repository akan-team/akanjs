---
"akanjs": patch
---

On Postgres, the first pages of a list whose condition has no index no longer read the whole table when the newest rows already fill them. A list of everything that is not done, or of rows that contain a common word, took 100 to 1,300 ms at a million rows and now takes one to three. The rows and their order are the same.
